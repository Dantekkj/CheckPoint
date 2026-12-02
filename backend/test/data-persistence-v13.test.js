'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {randomBytes} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const {protectDatabase} = require('../../scripts/data-guard.cjs');
const creds = () => ({JWT_SECRET:randomBytes(48).toString('hex'),CHECKPOINT_MASTER_KEY:randomBytes(32).toString('base64'),DB_PATH:'checkpoint.db'});
function isolate(fn) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-dados-v13-'));
  try {fn(root);}finally {fs.rmSync(root,{recursive:true,force:true});}
}

test('primeira instalação explícita e reinício preservam contas e senha hash', () => isolate(root => {
  const env=creds();
  const initial=protectDatabase({root,env,allowCreate:true});
  assert.equal(initial.newlyCreated,true);
  const db=new DatabaseSync(initial.dbPath);
  db.exec('CREATE TABLE users(id TEXT PRIMARY KEY, role TEXT, password TEXT)');
  db.prepare('INSERT INTO users VALUES(?,?,?)').run('owner','admin_master','$2b$12$hash-que-nao-deve-mudar');
  db.close();
  const reopen=protectDatabase({root,env});
  assert.equal(reopen.newlyCreated,false);
  assert.equal(reopen.installationId,initial.installationId);
  const final=new DatabaseSync(initial.dbPath,{readOnly:true});
  const restored=final.prepare('SELECT id,role,password FROM users').get();
  assert.equal(restored.id,'owner');
  assert.equal(restored.role,'admin_master');
  assert.equal(restored.password,'$2b$12$hash-que-nao-deve-mudar');
  final.close();
}));

test('não gera banco novo quando um banco existente desaparece', () => isolate(root => {
  const env=creds();
  const {dbPath}=protectDatabase({root,env,allowCreate:true});
  fs.rmSync(dbPath);
  assert.throws(()=>protectDatabase({root,env}),/BANCO NÃO ENCONTRADO/);
  assert.equal(fs.existsSync(dbPath),false);
}));

test('troca das chaves .env é rejeitada sem recriar contas', () => isolate(root => {
  const env=creds();
  const {dbPath}=protectDatabase({root,env,allowCreate:true});
  const old=fs.readFileSync(dbPath);
  assert.throws(()=>protectDatabase({root,env:{...env,...creds()}}),/NÃO corresponde/);
  assert.deepEqual(fs.readFileSync(dbPath),old);
}));

test('banco antigo sem marcador é adotado sem tocar nos usuários', () => isolate(root => {
  const env=creds();
  const dbPath=path.join(root,'checkpoint.db');
  const db=new DatabaseSync(dbPath);
  db.exec('CREATE TABLE users(id TEXT PRIMARY KEY,role TEXT)');
  db.prepare('INSERT INTO users VALUES (?,?)').run('original','admin_master');
  db.close();
  const result=protectDatabase({root,env});
  assert.equal(result.newlyCreated,false);
  assert.equal(protectDatabase({root,env}).installationId,result.installationId);
  const verify=new DatabaseSync(dbPath,{readOnly:true});
  assert.equal(verify.prepare('SELECT COUNT(*) AS n FROM users').get().n,1);
  verify.close();
}));

test('banco de outro PC não pode ser pareado com .env diferente', () => isolate(root => {
  const envA=creds(),envB=creds();
  protectDatabase({root,env:envA,allowCreate:true});
  assert.throws(()=>protectDatabase({root,env:envB}),/NÃO corresponde/);
}));
