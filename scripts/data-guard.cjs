'use strict';
// Identity guard for the local SQLite database. It never resets passwords,
// deletes accounts, generates replacement secrets or tries to synchronize DBs.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHmac, timingSafeEqual } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

function configuredPath(root, env = process.env) {
  return path.resolve(root, env.DB_PATH || 'checkpoint.db');
}

function proveIdentity(env, id) {
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32 || !env.CHECKPOINT_MASTER_KEY) {
    throw new Error('As chaves JWT_SECRET e CHECKPOINT_MASTER_KEY do .env são necessárias para proteger o banco. Restaure o .env original.');
  }
  return createHmac('sha256', `${env.CHECKPOINT_MASTER_KEY}:${env.JWT_SECRET}`)
    .update(`checkpoint-cosmos-database-v13:${id}`).digest('hex');
}

function sameProof(a, b) {
  const first = Buffer.from(String(a || ''), 'utf8');
  const second = Buffer.from(String(b || ''), 'utf8');
  return first.length === second.length && timingSafeEqual(first, second);
}

function protectDatabase({ root, env = process.env, allowCreate = false, print = () => {} }) {
  const dbPath = configuredPath(root, env);
  const present = fs.existsSync(dbPath);
  if (!present && !allowCreate) {
    throw new Error(`BANCO NÃO ENCONTRADO: ${dbPath}\n`+
      'O CheckPoint NÃO criou um banco vazio nem uma senha nova. Procure checkpoint.db, backups/ e o .env da instalação anterior.\n' +
      'Execute "npm run dados:diagnostico" para procurar cópias. Se esta for uma instalação realmente nova, use uma pasta limpa, sem .env.');
  }
  if (!present) fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  // Built-in SQLite lets us check the database before loading the app's
  // sqlite3 connection, which would otherwise create an empty file implicitly.
  const db = new DatabaseSync(dbPath, { readOnly: false });
  try {
    const integrity = db.prepare('PRAGMA quick_check').get();
    if (!integrity || Object.values(integrity)[0] !== 'ok') throw new Error('O arquivo SQLite não passou na verificação de integridade. Restaure um backup verificado.');
    const hasGuard = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='checkpoint_instance_guard'").get();
    if (hasGuard) {
      const stored = db.prepare('SELECT installation_id,config_proof FROM checkpoint_instance_guard WHERE id=1').get();
      if (!stored || !sameProof(stored.config_proof, proveIdentity(env, stored.installation_id))) {
        throw new Error('O .env NÃO corresponde a este banco. Login/2FA poderiam falhar. Restaure o PAR original .env + checkpoint.db. Nenhuma senha foi alterada.');
      }
      const duplicates = db.prepare('SELECT COUNT(*) AS total FROM checkpoint_instance_guard').get();
      if (duplicates.total !== 1) throw new Error('Identidade da instalação inconsistente. Restaure um backup.');
      print('[DADOS] Banco conhecido e chaves originais confirmadas. Nenhuma conta recriada.');
      return { dbPath, newlyCreated: false, installationId: stored.installation_id };
    }
    // Existing pre-v13 databases are adopted without changing their user data.
    // This initial pairing can't retroactively validate a prior master key;
    // from this point onward mixing DB and .env is rejected on startup.
    const installationId = randomUUID();
    const proof = proveIdentity(env, installationId);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`CREATE TABLE checkpoint_instance_guard (
        id INTEGER PRIMARY KEY CHECK (id=1),
        installation_id TEXT NOT NULL,
        config_proof TEXT NOT NULL,
        initialized_at TEXT NOT NULL
      )`);
      db.prepare('INSERT INTO checkpoint_instance_guard(id,installation_id,config_proof,initialized_at) VALUES(1,?,?,?)')
        .run(installationId, proof, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    print(present ? '[DADOS] Banco existente protegido contra troca de .env.' : '[DADOS] Banco novo preparado.');
    return { dbPath, newlyCreated: !present, installationId };
  } finally { db.close(); }
}

module.exports = { configuredPath, proveIdentity, protectDatabase };
