'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const root = path.resolve(__dirname, '..');
const backupRoot = path.join(root, 'backups');
const source = path.resolve(process.argv[2] || '');

if (!process.argv[2]) throw new Error('Informe o caminho de um backup SQLite consistente.');
if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error('Backup de origem não encontrado.');
if (!source.startsWith(backupRoot + path.sep)) throw new Error('A validação só aceita uma origem dentro da pasta backups.');

function quote(identifier) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function snapshot(file, projectedColumns = {}) {
  const database = new DatabaseSync(file, { readOnly: true });
  try {
    const integrity = database.prepare('PRAGMA integrity_check').get().integrity_check;
    const foreignKeyErrors = database.prepare('PRAGMA foreign_key_check').all().length;
    const userVersion = database.prepare('PRAGMA user_version').get().user_version;
    const names = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row => row.name);
    const tables = {};
    for (const name of names) {
      const columns = projectedColumns[name] || database.prepare(`PRAGMA table_info(${quote(name)})`).all().map(column => column.name);
      const rows = database.prepare(`SELECT ${columns.map(quote).join(',')} FROM ${quote(name)} ORDER BY rowid`).all();
      tables[name] = {
        columns,
        count: rows.length,
        hash: crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex'),
      };
    }
    return { integrity, foreignKeyErrors, userVersion, tables };
  } finally { database.close(); }
}

async function main() {
  const before = snapshot(source);
  if (before.integrity !== 'ok' || before.foreignKeyErrors) throw new Error('O backup de origem não está íntegro.');
  const stamp = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
  const destination = path.join(backupRoot, `migration-admin-v3-validation-${stamp}.sqlite`);
  fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);

  process.env.DB_PATH = destination;
  process.env.BACKUP_DIR = path.join(backupRoot, 'migration-validation-snapshots');
  const db = require('../backend/src/database');
  let migration;
  try { migration = await require('../backend/src/db/migrate').runMigrations(); }
  finally { await db.close(); }

  const originalColumns = Object.fromEntries(Object.entries(before.tables).map(([name, state]) => [name, state.columns]));
  const after = snapshot(destination, originalColumns);
  if (after.integrity !== 'ok' || after.foreignKeyErrors || after.userVersion !== 3) {
    throw new Error('A cópia migrada não passou nas verificações de integridade e versão.');
  }
  for (const [name, state] of Object.entries(before.tables)) {
    const migrated = after.tables[name];
    if (!migrated || migrated.count !== state.count || migrated.hash !== state.hash) {
      throw new Error(`Dados preexistentes alterados durante a migração: ${name}.`);
    }
  }
  for (const required of ['teams', 'team_members', 'leader_scope_state', 'organization_policies', 'admin_audit_events']) {
    if (!after.tables[required]) throw new Error(`Tabela administrativa ausente: ${required}.`);
  }
  console.log(JSON.stringify({
    source,
    destination,
    migrationBackup: migration.backup,
    sourceVersion: before.userVersion,
    migratedVersion: after.userVersion,
    preservedTables: Object.keys(before.tables).length,
    integrity: after.integrity,
    foreignKeyErrors: after.foreignKeyErrors,
  }, null, 2));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
