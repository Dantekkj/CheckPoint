const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
if (fs.existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));
const { DB_PATH } = require('../backend/src/config');

const password = process.env.CHECKPOINT_NEW_PASSWORD;

(async () => {
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  
  // Integrity
  const integrity = db.prepare('PRAGMA integrity_check').get();
  console.log('=== INTEGRIDADE ===');
  console.log('Status:', integrity.integrity_check);
  
  // FK check
  const fkErrors = db.prepare('PRAGMA foreign_key_check').all();
  console.log('FK Errors:', fkErrors.length);
  
  // Tables
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
  console.log('\n=== TABELAS ===');
  for (const { name } of tables) {
    const count = db.prepare('SELECT COUNT(*) as c FROM "' + name.replaceAll('"', '""') + '"').get();
    console.log(name + ': ' + count.c + ' rows');
  }
  
  // Users with login format verification
  const users = db.prepare('SELECT id, name, email, role, password, is_active FROM users ORDER BY name').all();
  console.log('\n=== USUÁRIOS ===');
  for (const user of users) {
    const hasCheckpointDomain = user.email && user.email.endsWith('@checkpoint');
    let passwordOk = '(sem senha definida)';
    if (password && user.password) {
      try {
        const match = await bcrypt.compare(password, user.password);
        passwordOk = match ? 'OK' : 'FALHA';
      } catch(e) {
        passwordOk = 'ERRO: ' + e.message;
      }
    }
    console.log(`[${user.id}] ${user.name} | login: ${user.email} | domain: ${hasCheckpointDomain ? 'OK' : 'FALHA'} | senha: ${passwordOk} | role: ${user.role} | ativo: ${user.is_active}`);
  }
  
  db.close();
})().catch(err => { console.error(err.message); process.exitCode = 1; });

