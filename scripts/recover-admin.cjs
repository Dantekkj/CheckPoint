'use strict';
// Recuperação presencial e explícita do ÚNICO Admin Master.
// Nunca recria usuários, não troca o banco nem mostra senhas antigas.
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');
const { randomBytes, randomUUID } = require('node:crypto');
const { DatabaseSync, backup } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const { protectDatabase } = require('./data-guard.cjs');

const root = path.resolve(__dirname, '..');
const privateBackupName = () => `antes-recuperacao-admin-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(4).toString('hex')}.sqlite`;

function getOwnerSummary(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('Banco não passou na verificação de integridade.');
    const owners = db.prepare("SELECT id,email,created_at,totp_enabled FROM users WHERE role='admin_master'").all();
    const counts = {
      users: db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
      tasks: db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n,
      requests: db.prepare('SELECT COUNT(*) AS n FROM requests').get().n,
    };
    if (owners.length !== 1) throw new Error(`Esperado exatamente um Admin Master, encontrados ${owners.length}. Nenhuma conta foi criada ou alterada.`);
    return { ...owners[0], counts };
  } finally { db.close(); }
}

async function recoverAdmin({ dbPath, backupDir, reset2fa = false } = {}) {
  if (!dbPath || !fs.existsSync(dbPath)) throw new Error('Banco não encontrado. Não será criado um novo.');
  if (!backupDir) throw new Error('Diretório para backup não informado.');
  const before = getOwnerSummary(dbPath);
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const backupPath = path.join(backupDir, privateBackupName());
  const src = new DatabaseSync(dbPath, { readOnly: true });
  try { await backup(src, backupPath); }
  finally { src.close(); }
  const original = new DatabaseSync(backupPath, { readOnly: true });
  try {
    if (original.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('Backup inválido. Nenhuma senha alterada.');
    const ownerCopy=original.prepare("SELECT id,email FROM users WHERE role='admin_master'").get();
    if (ownerCopy?.id !== before.id || ownerCopy?.email !== before.email) throw new Error('Backup não corresponde ao banco esperado.');
  } finally { original.close(); }

  const temporary = randomBytes(24).toString('base64url');
  const newHash = await bcrypt.hash(temporary, 12);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
    try {
      const current = db.prepare("SELECT id,email,totp_enabled FROM users WHERE role='admin_master'").all();
      if (current.length !== 1 || current[0].id !== before.id || current[0].email !== before.email) {
        throw new Error('Admin Master mudou durante a operação. Não foi alterado.');
      }
      const statement = reset2fa
        ? `UPDATE users SET password=?,must_change_password=1,totp_secret=NULL,totp_secret_encrypted=NULL,
            totp_enabled=0,totp_configured_at=NULL,totp_last_used_step=NULL,force_2fa_setup=1,
            force_2fa_reason='local_owner_recovery' WHERE id=? AND role='admin_master'`
        : `UPDATE users SET password=?,must_change_password=1,
            force_2fa_setup=CASE WHEN totp_enabled=0 THEN 1 ELSE force_2fa_setup END,
            force_2fa_reason=CASE WHEN totp_enabled=0 THEN 'local_owner_recovery' ELSE force_2fa_reason END
            WHERE id=? AND role='admin_master'`;
      const updated = db.prepare(statement).run(newHash, before.id);
      if (updated.changes !== 1) throw new Error('Não foi possível atualizar a conta principal.');
      db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(before.id);
      db.prepare('DELETE FROM recent_2fa_devices WHERE user_id=?').run(before.id);
      db.prepare('DELETE FROM totp_setup_challenges WHERE user_id=?').run(before.id);
      if (reset2fa) db.prepare('DELETE FROM totp_recovery_codes WHERE user_id=?').run(before.id);
      db.prepare(`INSERT INTO admin_audit_events
        (id,actor_user_id,action,target_type,target_id,outcome,details_json,created_at)
        VALUES(?,?,?,?,?,?,?,?)`).run(randomUUID(), before.id, 'owner.local_password_recovery', 'user', before.id, 'success', JSON.stringify({ reset_2fa: !!reset2fa, local_console: true, backup_created: true }),new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    const after = getOwnerSummary(dbPath);
    if (after.counts.users !== before.counts.users || after.counts.tasks !== before.counts.tasks || after.counts.requests !== before.counts.requests) {
      throw new Error('As contagens do banco mudaram durante a recuperação. Verifique o backup antes de continuar.');
    }
    const row = db.prepare('SELECT password FROM users WHERE id=?').get(before.id);
    if (!await bcrypt.compare(temporary, row.password)) throw new Error('A nova senha não passou na verificação.');
    return { email: before.email, temporary, backupPath, reset2fa: !!reset2fa, counts: after.counts };
  } finally { db.close(); }
}

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Execute este comando PRESENCIALMENTE em um terminal interativo do computador servidor. Não é permitido automatizar a recuperação.');
  }
  const envFile = path.join(root, '.env');
  if (!fs.existsSync(envFile)) throw new Error('Falta o .env original. Não gere chaves novas; procure um backup da instalação anterior.');
  require('./safe-install.cjs').enforceLocalEnv(envFile);
  process.loadEnvFile(envFile);
  const { DB_PATH, BACKUP_DIR } = require('../backend/src/config');
  const { dbPath } = protectDatabase({ root, print: console.log });
  const owner = getOwnerSummary(dbPath);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('\n=== RECUPERAÇÃO LOCAL DO ADMIN MASTER ===');
    console.log('Primeiro DESLIGUE o npm run dev (Ctrl+C) para evitar operações simultâneas.');
    console.log('Banco:', DB_PATH);
    console.log('Conta encontrada:',owner.email, '| Criada em:',owner.created_at);
    console.log('Registros:', `${owner.counts.users} usuário(s), ${owner.counts.tasks} tarefa(s), ${owner.counts.requests} solicitação(ões)`);
    console.log('O comando NÃO recupera contas que não estejam neste banco.');
    const confirmation = (await rl.question('Para gerar UMA nova senha temporária só dessa conta, digite RECUPERAR: ')).trim();
    if (confirmation !== 'RECUPERAR') { console.log('Cancelado, sem alterações.'); return; }
    let reset2fa = false;
    if (owner.totp_enabled) {
      const response = (await rl.question('2FA existente: ENTER preserva o autenticador; RESETAR 2FA invalida o antigo: ')).trim();
      if (response && response !== 'RESETAR 2FA') { console.log('Cancelado, sem alterações.'); return; }
      reset2fa = response === 'RESETAR 2FA';
    }
    const result = await recoverAdmin({ dbPath, backupDir: BACKUP_DIR, reset2fa });
    console.log('\n[SUCESSO] Senha alterada no banco confirmado e sessões antigas revogadas.');
    console.log('E-mail:', result.email);
    console.log('SENHA TEMPORÁRIA (só agora):', result.temporary);
    console.log('Backup de segurança:', result.backupPath);
    console.log('Entre no CheckPoint, configure 2FA se solicitado e ALTERE A SENHA no primeiro acesso.');
    console.log('NÃO publique este terminal, senha, backup ou .env no GitHub.');
  } finally { rl.close(); }
}
if (require.main === module) main().catch(e => {console.error('[RECUPERAÇÃO] '+e.message);process.exitCode=1;});
module.exports = { getOwnerSummary, recoverAdmin };
