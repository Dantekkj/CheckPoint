'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const { recoverAdmin, getOwnerSummary } = require('../../scripts/recover-admin.cjs');

function fixture(initialTotp = 0) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-v14-recovery-'));
  const file = path.join(root,'checkpoint.db');
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT,role TEXT,password TEXT,created_at TEXT,
      must_change_password INTEGER,totp_enabled INTEGER,totp_secret TEXT,totp_secret_encrypted TEXT,
      totp_configured_at TEXT,totp_last_used_step INTEGER,force_2fa_setup INTEGER,force_2fa_reason TEXT);
    CREATE TABLE tasks(id TEXT);
    CREATE TABLE requests(id TEXT);
    CREATE TABLE auth_sessions(id TEXT,user_id TEXT);
    CREATE TABLE recent_2fa_devices(id TEXT,user_id TEXT);
    CREATE TABLE totp_setup_challenges(id TEXT,user_id TEXT);
    CREATE TABLE totp_recovery_codes(id TEXT,user_id TEXT);
    CREATE TABLE admin_audit_events(id TEXT,actor_user_id TEXT,action TEXT,target_type TEXT,
      target_id TEXT,outcome TEXT,details_json TEXT,created_at TEXT);
    INSERT INTO tasks VALUES('task-a');
    INSERT INTO requests VALUES('request-a');
    INSERT INTO auth_sessions VALUES('session-a','master');
    INSERT INTO recent_2fa_devices VALUES('device-a','master');
    INSERT INTO totp_setup_challenges VALUES('challenge-a','master');
    INSERT INTO totp_recovery_codes VALUES('code-a','master');
  `);
  db.prepare(`INSERT INTO users VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('master','admin@checkpoint.com','admin_master',bcrypt.hashSync('senha-antiga',4),'2026-11-07T12:00:00Z',0,initialTotp,'secret-old','encrypted-old','2026-11-07T13:00:00Z',1,0,null);
  db.close();
  return { root, file, backups: path.join(root,'backups'), cleanup: () => fs.rmSync(root,{recursive:true,force:true}) };
}

test('recuperar a senha preserva conta, tarefas, solicitações e 2FA habilitado',async()=>{
  const f=fixture(1);
  try {
    const before=getOwnerSummary(f.file);
    const result=await recoverAdmin({dbPath:f.file,backupDir:f.backups,reset2fa:false});
    assert.equal(result.email,'admin@checkpoint.com');
    assert.ok(fs.existsSync(result.backupPath));
    const db=new DatabaseSync(f.file);
    const owner=db.prepare('SELECT * FROM users').get();
    assert.equal(owner.id,'master');
    assert.equal(owner.totp_enabled,1);
    assert.equal(owner.totp_secret,'secret-old');
    assert.equal(owner.must_change_password,1);
    assert.equal(await bcrypt.compare(result.temporary,owner.password),true);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM auth_sessions').get().n,0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recent_2fa_devices').get().n,0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n,1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM requests').get().n,1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM totp_recovery_codes').get().n,1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM admin_audit_events').get().n,1);
    db.close();
    const backupDb=new DatabaseSync(result.backupPath,{readOnly:true});
    assert.equal(backupDb.prepare('SELECT password FROM users WHERE id=?').get('master').password !== owner.password,true);
    backupDb.close();
    assert.deepEqual(getOwnerSummary(f.file).counts,before.counts);
  } finally { f.cleanup(); }
});

test('apagar 2FA antigo só com opção explícita e exigir novo cadastramento',async()=>{
  const f=fixture(1);
  try {
    const result=await recoverAdmin({dbPath:f.file,backupDir:f.backups,reset2fa:true});
    const db=new DatabaseSync(f.file);
    const user=db.prepare('SELECT * FROM users').get();
    assert.equal(user.totp_enabled,0);
    assert.equal(user.totp_secret,null);
    assert.equal(user.totp_secret_encrypted,null);
    assert.equal(user.force_2fa_setup,1);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM totp_recovery_codes').get().n,0);
    assert.equal(await bcrypt.compare(result.temporary,user.password),true);
    db.close();
  } finally { f.cleanup(); }
});

test('sem Admin Master não cria outro nem altera os dados',async()=>{
  const f=fixture(0);
  try {
    const db=new DatabaseSync(f.file);
    db.prepare("UPDATE users SET role='employee'").run();
    db.close();
    await assert.rejects(()=>recoverAdmin({dbPath:f.file,backupDir:f.backups}),/exatamente um Admin Master/);
    const check=new DatabaseSync(f.file);
    assert.equal(check.prepare('SELECT COUNT(*) AS n FROM users').get().n,1);
    check.close();
    assert.equal(fs.existsSync(f.backups),false);
  } finally { f.cleanup(); }
});
