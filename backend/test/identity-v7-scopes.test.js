'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomBytes,randomUUID}=require('node:crypto');
const bcrypt=require('bcryptjs');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'checkpoint-v7-scopes-'));
process.env.DB_PATH=path.join(temp,'test.sqlite');
process.env.BACKUP_DIR=path.join(temp,'backups');
process.env.UPLOAD_DIR=path.join(temp,'uploads');
process.env.JWT_SECRET=randomBytes(48).toString('hex');
process.env.CHECKPOINT_MASTER_KEY=randomBytes(32).toString('base64');
process.env.NODE_ENV='test';
delete process.env.CHECKPOINT_AUTO_OWNER;
const db=require('../src/database');
const {startServer}=require('../src/app');
const {generateTotp,TOTP_PURPOSE}=require('../src/services/two-factor');
const {encryptSecret}=require('../src/services/secret-box');

test('COSMOS v7: gestor aprova somente sua equipe, valida tarefa e nunca redefine 2FA',async()=>{
  const app=await startServer({port:0,host:'127.0.0.1'});
  const url=`http://127.0.0.1:${app.server.address().port}/api`;
  const request=async(method,path,body,cookie)=>{
    const r=await fetch(url+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},body:body?JSON.stringify(body):undefined});
    return {code:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};
  };
  try {
    const pwd='SenhaDeTesteGestor!123456';
    const managerSecret='JBSWY3DPEHPK3PXP';
    const managerHash=await bcrypt.hash(pwd,4);
    await db.prepare(`INSERT INTO users(id,name,email,password,role,is_active,totp_enabled,
      totp_secret_encrypted,admission_status,force_2fa_setup)
      VALUES('manager1','Gestora','gestora@example.com',?,'manager',1,1,?,'active',0)`)
      .run(managerHash,encryptSecret(managerSecret,TOTP_PURPOSE));
    const one='team-'+randomUUID(),two='team-'+randomUUID(),at=new Date().toISOString();
    await db.prepare('INSERT INTO teams(id,name,is_active,created_at,updated_at) VALUES(?,?,1,?,?)').run(one,'Equipe A',at,at);
    await db.prepare('INSERT INTO teams(id,name,is_active,created_at,updated_at) VALUES(?,?,1,?,?)').run(two,'Equipe B',at,at);
    await db.prepare(`INSERT INTO team_members(team_id,user_id,membership_role,added_at) VALUES(?,?,'leader',?)`).run(one,'manager1',at);
    const managerLogin=await request('POST','/auth/login',{email:'gestora@example.com',password:pwd,totp_code:generateTotp(managerSecret)});
    assert.equal(managerLogin.code,200,JSON.stringify(managerLogin.data));
    const manager=managerLogin.cookie;
    assert.ok(manager);
    assert.equal((await request('POST','/admin/users/manager1/2fa/reset',{},manager)).code,400);
    const first={name:'Funcionario A',email:'a@example.com',password:'SenhaFuncionarioForte@123',requested_team_id:one};
    const second={...first,name:'Funcionario B',email:'b@example.com',requested_team_id:two};
    assert.equal((await request('POST','/auth/register',first)).code,202);
    assert.equal((await request('POST','/auth/register',second)).code,202);
    const firstId=(await db.prepare('SELECT id FROM users WHERE email=?').get(first.email)).id;
    const secondId=(await db.prepare('SELECT id FROM users WHERE email=?').get(second.email)).id;
    const pending=(await request('GET','/users/access-requests',undefined,manager));
    assert.equal(pending.code,200);
    assert.ok(pending.data.requests.some(r=>r.id===firstId));
    assert.ok(!pending.data.requests.some(r=>r.id===secondId));
    assert.equal((await request('POST',`/users/access-requests/${secondId}/decision`,{decision:'approve',role:'employee',team_id:two},manager)).code,403);
    assert.equal((await request('POST',`/users/access-requests/${firstId}/decision`,{decision:'approve',role:'admin',team_id:one},manager)).code,400);
    assert.equal((await request('POST',`/users/access-requests/${firstId}/decision`,{decision:'approve',role:'employee',team_id:one},manager)).code,200);
    assert.equal((await db.prepare('SELECT admission_status FROM users WHERE id=?').get(firstId)).admission_status,'active');
    const updated=await request('PATCH',`/users/${firstId}/work-profile`,{position:'Analista',department:'Operações',team_id:one},manager);
    assert.equal(updated.code,200,JSON.stringify(updated.data));
    assert.equal(updated.data.department,'Operações');
    assert.equal((await request('PATCH',`/users/${firstId}/work-profile`,{team_id:two},manager)).code,403);
    assert.equal((await request('PATCH',`/users/${firstId}/work-profile`,{role:'admin'},manager)).code,400);

    const task=await request('POST','/tasks',{title:'Entrega A',assignee_id:firstId,validator_id:'manager1'},manager);
    assert.equal(task.code,201,JSON.stringify(task.data));
    // A pending user is rejected before the scope check, and an active outsider must also be denied.
    assert.equal((await request('POST','/tasks',{title:'Pendente B',assignee_id:secondId,validator_id:'manager1'},manager)).code,400);
    await db.prepare("UPDATE users SET admission_status='active',is_active=1 WHERE id=?").run(secondId);
    assert.equal((await request('POST','/tasks',{title:'Fora do escopo B',assignee_id:secondId,validator_id:'manager1'},manager)).code,403);
    const employed=await request('POST','/auth/login',{email:first.email,password:first.password});
    assert.equal(employed.code,200);
    assert.equal((await request('GET','/tasks',undefined,employed.cookie)).code,403);
    const directory=await request('GET','/users',undefined,manager);
    assert.equal(directory.code,200);
    assert.ok(!directory.data.some(u=>u.id===secondId));
  } finally {
    await app.close();
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:50});
  }
});
