'use strict';
const fs = require('node:fs');
const path = require('node:path');
const db = require('../database');
const { BACKUP_DIR } = require('../config');

async function ensureDailyDbBackup() {
  const count = await db.prepare('SELECT COUNT(*) AS n FROM users').get();
  if (!count?.n) return; // A first-use empty database is not a useful recovery point.
  const date = new Date().toISOString().slice(0, 10);
  const directory = path.join(BACKUP_DIR, 'automaticos');
  const filename = path.join(directory, `checkpoint-${date}.sqlite`);
  if (fs.existsSync(filename)) return;
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  try {
    await db.backup(filename); // SQLite VACUUM INTO: safe with WAL and concurrent readers.
    console.log(`[DADOS] Backup diário SQLite íntegro: ${filename}`);
  } catch (error) {
    console.error(`[DADOS] Não foi possível criar backup automático: ${error.message}`);
    // Abort instead of continuing without the expected recovery safeguard.
    throw error;
  }
}
module.exports = { ensureDailyDbBackup };
