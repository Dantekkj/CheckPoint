const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const { DB_PATH } = require('./config');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const native = new sqlite3.Database(DB_PATH);
native.configure('busyTimeout', 10000);
const context = new AsyncLocalStorage();
let queue = Promise.resolve();
function exclusive(operation) {
  if (context.getStore()) return operation();
  const pending = queue.then(operation);
  queue = pending.catch(() => {});
  return pending;
}
function call(method, sql, params = []) {
  return new Promise((resolve, reject) => {
    native[method](sql, params, function (error, result) {
      if (error) reject(error);
      else resolve(method === 'run' ? { lastID: this.lastID, changes: this.changes } : result);
    });
  });
}
const ready = new Promise((resolve, reject) => {
  native.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;', error => error ? reject(error) : resolve());
});
const db = {
  ready, path: DB_PATH,
  prepare(sql) {
    return {
      get: (...params) => exclusive(async () => { await ready; return call('get', sql, params); }),
      all: (...params) => exclusive(async () => { await ready; return (await call('all', sql, params)) || []; }),
      run: (...params) => exclusive(async () => { await ready; return call('run', sql, params); }),
    };
  },
  exec(sql) {
    return exclusive(async () => {
      await ready;
      return new Promise((resolve, reject) => native.exec(sql, error => error ? reject(error) : resolve()));
    });
  },
  transaction(operation) {
    if (context.getStore()) return operation(db);
    return exclusive(() => context.run(true, async () => {
      await db.exec('BEGIN IMMEDIATE');
      try {
        const result = await operation(db);
        await db.exec('COMMIT');
        return result;
      } catch (error) {
        await db.exec('ROLLBACK').catch(() => {});
        throw error;
      }
    }));
  },
  async backup(destination) {
    const target = path.resolve(destination);
    if (target === DB_PATH || fs.existsSync(target)) throw new Error('O destino do backup já existe.');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // VACUUM INTO creates a consistent snapshot, including committed WAL contents.
    await db.prepare('VACUUM INTO ?').run(target);
    const snapshot = new sqlite3.Database(target, sqlite3.OPEN_READONLY);
    try {
      const check = await new Promise((resolve, reject) => snapshot.get('PRAGMA integrity_check', (error, row) => error ? reject(error) : resolve(row)));
      if (check.integrity_check !== 'ok') throw new Error('O backup não passou na verificação de integridade.');
    } finally {
      await new Promise((resolve, reject) => snapshot.close(error => error ? reject(error) : resolve()));
    }
    return target;
  },
  close() { return exclusive(() => new Promise((resolve, reject) => native.close(error => error ? reject(error) : resolve()))); },
};
module.exports = db;

