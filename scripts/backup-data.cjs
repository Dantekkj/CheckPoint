'use strict';
// Explicit offline full backup: database, .env and files, without publishing passwords.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync, backup } = require('node:sqlite');
const root = path.resolve(__dirname, '..');
const envPath = path.join(root, '.env');
if (!fs.existsSync(envPath)) throw new Error('Falta o .env. Restaure o arquivo original antes do backup.');
process.loadEnvFile(envPath);
const config = require('../backend/src/config');
const { protectDatabase } = require('./data-guard.cjs');
const { dbPath } = protectDatabase({ root, print: console.log });
const unique = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
const output = path.join(config.BACKUP_DIR, `backup-completo-${unique}`);

(async () => {
  fs.mkdirSync(output, { recursive: true, mode: 0o700 });
  const source = new DatabaseSync(dbPath, { readOnly: true });
  try {
    await backup(source, path.join(output, 'checkpoint.db'));
  } finally { source.close(); }
  const snapshot = new DatabaseSync(path.join(output, 'checkpoint.db'), { readOnly: true });
  try {
    if (snapshot.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') {
      throw new Error('O backup do banco não passou no teste de integridade.');
    }
  } finally { snapshot.close(); }
  fs.copyFileSync(envPath, path.join(output, '.env'));
  if (fs.existsSync(config.UPLOAD_DIR)) {
    fs.cpSync(config.UPLOAD_DIR, path.join(output, 'uploads'), { recursive: true, force: false });
  }
  fs.writeFileSync(path.join(output, 'LEIA_ANTES_DE_RESTAURAR.txt'),
    'Backup PARTICULAR: contem o banco de dados, .env (segredos) e arquivos privados.\n' +
    'NAO publique esta pasta em Git, nuvem publica, chat de terceiros ou repositorios.\n' +
    'Para restaurar: desligue o servidor, salve primeiro a instalacao atual, e restaure o banco, .env e uploads juntos.\n' +
    'Se DB_PATH/UPLOAD_DIR eram personalizados, configure os caminhos correspondentes.\n' +
    'Nao sobrescreva uma base com dados mais novos sem comparar os backups.\n');
  console.log(`[DADOS] Backup COMPLETO salvo fora do Git em: ${output}`);
  console.log('[DADOS] Contém segredos privados. Não publique essa pasta no GitHub.');
})().catch(error => { console.error('[DADOS] '+error.message); process.exitCode = 1; });
