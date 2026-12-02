'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cosmos-ramais-'));
Object.assign(process.env, {
  DB_PATH:path.join(temporary,'cosmos.sqlite'),BACKUP_DIR:path.join(temporary,'backups'),
  UPLOAD_DIR:path.join(temporary,'uploads'),JWT_SECRET:randomBytes(48).toString('hex'),
  CHECKPOINT_MASTER_KEY:randomBytes(32).toString('base64'),NODE_ENV:'test',
});
const db=require('../src/database');
const { startServer }=require('../src/app');
const { ensureExtension }=require('../src/services/extension-numbers');

test('new ramais are randomly allocated, unique and never replace an existing number', async () => {
  const app=await startServer({host:'127.0.0.1',port:0});
  try {
    const first = [];
    for (let i=0; i<12; i++) {
      const userId=`user-${i}`;
      const allocated=await db.transaction(async tx=>{
        await tx.prepare('INSERT INTO users(id,name,email,password,role) VALUES(?,?,?,?,?)')
          .run(userId,`Pessoa ${i}`,`person-${i}@example.org`,'unused-test-hash','employee');
        return ensureExtension(tx,userId);
      });
      assert.ok(Number(allocated.extension_number)>=100);
      assert.ok(Number(allocated.extension_number)<=999);
      first.push(allocated.extension_number);
      const again=await db.transaction(tx=>ensureExtension(tx,userId));
      assert.equal(again.extension_number,allocated.extension_number);
    }
    assert.equal(new Set(first).size,12,'Nenhum ramal novo pode se repetir.');
    const rows=await db.prepare('SELECT extension_number FROM extensions ORDER BY extension_number').all();
    assert.equal(rows.length,12);
    assert.equal((await db.prepare('PRAGMA integrity_check').get()).integrity_check,'ok');
  } finally {await app.close();fs.rmSync(temporary,{recursive:true,force:true});}
});
