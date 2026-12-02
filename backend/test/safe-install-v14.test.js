'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {assertNewInstallSafe,enforceLocalEnv}=require('../../scripts/safe-install.cjs');
function isolate(fn){ const p=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-safe-install-'));try { fn(p); } finally {fs.rmSync(p,{recursive:true,force:true});}}
test('não cria instalação nova ao lado de banco antigo salvo',()=>isolate(p=>{
 const old=path.join(p,'CheckPoint-antigo'),newDir=path.join(p,'CheckPoint-novo');
 fs.mkdirSync(old);fs.mkdirSync(newDir);fs.writeFileSync(path.join(old,'checkpoint.db'),'arquivo');
 assert.throws(()=>assertNewInstallSafe(newDir,{}),/existe outro CheckPoint/);
 assert.doesNotThrow(()=>assertNewInstallSafe(newDir,{CHECKPOINT_NOVA_INSTALACAO:'1'}));
}));
test('não bloqueia instalação nova sem pastas vizinhas contendo banco',()=>isolate(p=>{
 const dir=path.join(p,'CheckPoint');fs.mkdirSync(dir);assert.doesNotThrow(()=>assertNewInstallSafe(dir,{}));
}));
test('rejeita DB_PATH e chaves diferentes das declaradas no .env',()=>isolate(p=>{
 const envFile=path.join(p,'.env');fs.writeFileSync(envFile,'DB_PATH=checkpoint.db\nJWT_SECRET=abc\nCHECKPOINT_MASTER_KEY=def\n');
 assert.throws(()=>enforceLocalEnv(envFile,{DB_PATH:'outro.db'}),/DB_PATH/);
 assert.throws(()=>enforceLocalEnv(envFile,{JWT_SECRET:'outra'}),/JWT_SECRET/);
 assert.doesNotThrow(()=>enforceLocalEnv(envFile,{DB_PATH:'checkpoint.db',JWT_SECRET:'abc'}));
}));
