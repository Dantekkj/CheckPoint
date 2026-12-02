const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const { buildLoginPlan, updateCredentials } = require('../../scripts/update-checkpoint-logins.cjs');

test('logins normalizam nomes e resolvem duplicatas sem roubar nomes existentes', () => {
  const users = [{id:'a',name:'João Silva'},{id:'b',name:'JOAO  SILVA'},{id:'c',name:'Joao Silva2'},{id:'d',name:'Maria-Souza'}];
  const result = buildLoginPlan(users);
  assert.deepEqual(result.map(u=>u.login).sort(),['joaosilva@checkpoint','joaosilva2@checkpoint','joaosilva3@checkpoint','mariasouza@checkpoint'].sort());
  assert.deepEqual(buildLoginPlan([...users].reverse()),result);
  assert.throws(()=>buildLoginPlan([{id:'invalid',name:'   '}]),/Nome/);
});

test('atualização de credenciais preserva dados e cria backup anterior incluindo WAL', async () => {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'checkpoint-credentials-'));
  const databasePath=path.join(temp,'db.sqlite');
  let db;
  try {
    db=new DatabaseSync(databasePath);
    db.exec("PRAGMA journal_mode=WAL; CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT,email TEXT UNIQUE,password TEXT,role TEXT,is_active INTEGER); CREATE TABLE tasks(id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),title TEXT);");
    const old=await bcrypt.hash('old-password',4);
    db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?)').run('a','João Silva','joaosilva2@checkpoint',old,'leader',1);
    db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?)').run('b','Joao Silva','joaosilva@checkpoint',old,'member',0);
    db.prepare('INSERT INTO tasks VALUES(?,?,?)').run('task','a','Preservar exatamente');
    const report=await updateCredentials({databasePath,backupDirectory:path.join(temp,'backups'),password:'check123'});
    assert.equal(report.otherDataUnchanged,true);
    assert.equal(report.users.length,2);
    const rows=db.prepare('SELECT * FROM users ORDER BY id').all();
    assert.equal(rows[0].role,'leader');assert.equal(rows[1].is_active,0);
    for(const row of rows){assert.equal(await bcrypt.compare('check123',row.password),true);assert.equal(bcrypt.getRounds(row.password),12);}
    assert.notEqual(rows[0].password,rows[1].password);
    assert.equal(db.prepare('SELECT title FROM tasks').get().title,'Preservar exatamente');
    const before=new DatabaseSync(report.backup,{readOnly:true});
    try{assert.equal(before.prepare('SELECT password FROM users WHERE id=?').get('a').password,old);assert.equal(before.prepare('SELECT COUNT(*) n FROM tasks').get().n,1);}finally{before.close();}
  }finally{
    db?.close();
    if(!path.resolve(temp).startsWith(path.resolve(os.tmpdir())+path.sep+'checkpoint-credentials-'))throw new Error('Unsafe cleanup');
    fs.rmSync(temp,{recursive:true,force:true});
  }
});
