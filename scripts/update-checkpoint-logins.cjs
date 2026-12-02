const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync, backup } = require('node:sqlite');
const { createHash, randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');

function normalizeName(str) {
  return str.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function buildLoginPlan(users) {
  const firstNames = users.map(u => normalizeName(u.name.split(/\s+/)[0]));
  const firstNameCounts = {};
  firstNames.forEach(fn => { firstNameCounts[fn] = (firstNameCounts[fn] || 0) + 1; });

  const entries = users.map(user => {
    const fn = normalizeName(user.name.split(/\s+/)[0]);
    const full = normalizeName(user.name);
    if (!full || full.length > 230) throw new Error('Nome não pode gerar login válido: ' + user.id);
    const base = (fn && firstNameCounts[fn] === 1 && !users.some(other => other !== user && normalizeName(other.name) === fn)) ? fn : full;
    return { ...user, base };
  }).sort((a, b) => a.base.localeCompare(b.base) || a.id.localeCompare(b.id));
  const reserved = new Set(entries.map(user => user.base));
  const used = new Set();
  return entries.map(user => {
    let local = user.base, suffix = 2;
    if (used.has(local)) {
      do { local = user.base + suffix++; } while (used.has(local) || reserved.has(local));
    }
    used.add(local);
    return { id: user.id, name: user.name, login: local + '@checkpoint', is_active: user.is_active };
  });
}

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function snapshot(db, omitCredentials = false) {
  const schema = db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(({ name }) => {
    const rows = db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"').all().map(row => {
      if (omitCredentials && name === 'users') { delete row.email; delete row.password; delete row.must_change_password; delete row.totp_secret; delete row.totp_enabled; }
      return JSON.stringify(row);
    }).sort();
    return { table: name, rows: rows.length, digest: digest(rows) };
  });
  return { schema: digest(schema), tables };
}

async function updateCredentials({ databasePath, backupDirectory, password }) {
  if (!fs.existsSync(databasePath)) throw new Error('Banco existente não encontrado.');
  if (typeof password !== 'string' || !password.length || Buffer.byteLength(password) > 72) throw new Error('Informe a senha por CHECKPOINT_NEW_PASSWORD (até 72 bytes).');
  const initial = new DatabaseSync(databasePath, { readOnly: true });
  let users;
  try { users = initial.prepare('SELECT id,name,email,is_active FROM users ORDER BY id').all(); } finally { initial.close(); }
  if (!users.length) throw new Error('O banco não contém colaboradores. Nenhum usuário será criado.');
  const plan = buildLoginPlan(users);
  const hashes = new Map();
  for (const user of plan) hashes.set(user.id, await bcrypt.hash(password, 12));
  fs.mkdirSync(backupDirectory, { recursive: true });
  const backupPath = path.join(backupDirectory, 'before-login-update-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0, 8) + '.sqlite');
  const db = new DatabaseSync(databasePath);
  let transaction = false;
  try {
    db.exec('PRAGMA busy_timeout=10000; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;');
    transaction = true;
    if (digest(users) !== digest(db.prepare('SELECT id,name,email,is_active FROM users ORDER BY id').all())) throw new Error('Colaboradores alterados durante a preparação; operação cancelada.');
    const before = snapshot(db);
    const preserved = snapshot(db, true);
    const source = new DatabaseSync(databasePath, { readOnly: true });
    try { await backup(source, backupPath); } finally { source.close(); }
    const copy = new DatabaseSync(backupPath, { readOnly: true });
    try {
      if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' || digest(snapshot(copy)) !== digest(before)) throw new Error('Backup não corresponde integralmente ao banco. Alteração cancelada.');
    } finally { copy.close(); }
    const foreignKeysBefore = digest(db.prepare('PRAGMA foreign_key_check').all());
    // Temporary unique addresses permit swaps without violating the UNIQUE constraint.
    const stage = db.prepare('UPDATE users SET email=? WHERE id=?');
    for (const user of plan) stage.run('credential-update-' + randomUUID() + '@checkpoint', user.id);
    const update = db.prepare('UPDATE users SET email=?,password=? WHERE id=?');
    for (const user of plan) {
      if (update.run(user.login, hashes.get(user.id), user.id).changes !== 1) throw new Error('Quantidade inesperada de colaboradores atualizados.');
    }
    // Mark must_change_password if column exists (additive migration)
    const userCols = db.prepare('PRAGMA table_info(users)').all();
    if (userCols.some(c => c.name === 'must_change_password')) {
      db.prepare('UPDATE users SET must_change_password=1').run();
    }
    if (digest(snapshot(db, true)) !== digest(preserved)) throw new Error('Dados fora das credenciais foram alterados; revertendo.');
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' || digest(db.prepare('PRAGMA foreign_key_check').all()) !== foreignKeysBefore) throw new Error('Verificação de integridade falhou; revertendo.');
    for (const user of plan) {
      const saved = db.prepare('SELECT email,password FROM users WHERE id=?').get(user.id);
      if (saved.email !== user.login || !await bcrypt.compare(password, saved.password)) throw new Error('Credenciais não passaram na verificação; revertendo.');
    }
    db.exec('COMMIT'); transaction = false;
    return { updatedAt: new Date().toISOString(), backup: backupPath, integrity: 'ok', otherDataUnchanged: true, tablesPreserved: preserved.tables.map(({ table, rows }) => ({ table, rows })), users: plan };
  } catch (error) {
    if (transaction) db.exec('ROLLBACK');
    throw error;
  } finally { db.close(); }
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  if (fs.existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));
  const { DB_PATH, BACKUP_DIR } = require('../backend/src/config');
  (async () => {
    if (!process.argv.includes('--apply')) {
      const db = new DatabaseSync(DB_PATH, { readOnly: true });
      try { console.log(JSON.stringify(buildLoginPlan(db.prepare('SELECT id,name,is_active FROM users').all()), null, 2)); } finally { db.close(); }
      return;
    }
    const report = await updateCredentials({ databasePath: DB_PATH, backupDirectory: BACKUP_DIR, password: process.env.CHECKPOINT_NEW_PASSWORD });
    fs.mkdirSync(path.join(root, 'test-results'), { recursive: true });
    fs.writeFileSync(path.join(root, 'test-results/credential-update.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  })().catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { buildLoginPlan, updateCredentials, snapshot };
