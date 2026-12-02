'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {randomBytes,randomUUID}=require('node:crypto');const bcrypt=require('bcryptjs');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-v7-'));
process.env.DB_PATH=path.join(temp,'test.sqlite');process.env.BACKUP_DIR=path.join(temp,'backups');
process.env.UPLOAD_DIR=path.join(temp,'uploads');process.env.JWT_SECRET=randomBytes(48).toString('hex');
process.env.CHECKPOINT_MASTER_KEY=randomBytes(32).toString('base64');process.env.NODE_ENV='test';
delete process.env.CHECKPOINT_AUTO_OWNER;delete process.env.APP_ORIGIN;
const db=require('../src/database');
const {startServer}=require('../src/app');
const {provisionOwner}=require('../src/services/owner-bootstrap');
const {generateTotp,TOTP_PURPOSE}=require('../src/services/two-factor');
const {encryptSecret}=require('../src/services/secret-box');

test('COSMOS v7: único Master, cadastro pendente, 2FA obrigatório e TI sem políticas globais',async()=>{
  const runtime=await startServer({port:0,host:'127.0.0.1'});
  const base=`http://127.0.0.1:${runtime.server.address().port}/api`;
  const call=async(method,url,body,cookie)=>{
    const response=await fetch(base+url,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body?JSON.stringify(body):undefined});
    const data=await response.json();
    return {status:response.status,data,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  };
  try{
    assert.ok((await db.prepare('PRAGMA user_version').get()).user_version >= 7, 'Migrações posteriores preservam o contrato v7');
    assert.equal((await call('POST','/auth/setup/first-leader',{name:'Inseguro'})).status,404);
    const captured=[];
    const result=await provisionOwner(db,{emit:s=>captured.push(s)});
    assert.equal(result.created,true);
    assert.equal((await provisionOwner(db,{emit:()=>{}})).created,false);
    assert.equal((await db.prepare("SELECT count(*) n FROM users WHERE role='admin_master'").get()).n,1);
    const pass=captured.find(s=>s.includes('Senha temporária:')).split('Senha temporária: ')[1];
    let login=await call('POST','/auth/login',{email:'admin@checkpoint.com',password:pass});
    assert.equal(login.status,200,JSON.stringify(login.data));
    let master=login.cookie;
    assert.equal(login.data.user.must_change_password,true);
    assert.equal((await call('GET','/tasks',undefined,master)).status,403);
    assert.equal((await call('PATCH','/auth/change-password',{current_password:pass,new_password:'Senha-Master-Segura-9981'},master)).status,200);
    assert.equal((await call('GET','/tasks',undefined,master)).status,403);
    const setup=await call('POST','/auth/2fa/setup',{},master);
    assert.equal(setup.status,200,JSON.stringify(setup.data));
    const verified=await call('POST','/auth/2fa/verify',{challenge_id:setup.data.challenge_id,code:generateTotp(setup.data.manual_key)},master);
    assert.equal(verified.status,200,JSON.stringify(verified.data));
    assert.ok(Array.isArray(verified.data.recovery_codes));
    assert.equal((await call('GET','/tasks',undefined,master)).status,200);
    assert.equal((await call('POST','/auth/2fa/disable',{},master)).status,403);
    assert.equal((await call('POST','/auth/logout',{},master)).status,200);
    login=await call('POST','/auth/login',{email:'admin@checkpoint.com',password:'Senha-Master-Segura-9981'});
    assert.equal(login.data.require_2fa,true);
    login=await call('POST','/auth/login',{email:'admin@checkpoint.com',password:'Senha-Master-Segura-9981',recovery_code:verified.data.recovery_codes[0]});
    assert.equal(login.status,200,JSON.stringify(login.data));master=login.cookie;
    // Restrict the signup API against privilege injection.
    const signup={name:'Ana Funcionária',email:'ana@example.com',password:'SenhaFuncionaria#987'};
    assert.equal((await call('POST','/auth/register',{...signup,role:'admin_master'})).status,400);
    let request=await call('POST','/auth/register',signup);
    assert.equal(request.status,202,JSON.stringify(request.data));
    assert.equal((await call('POST','/auth/login',{email:signup.email,password:signup.password})).data.code,'ACCESS_PENDING');
    const ana=await db.prepare('SELECT * FROM users WHERE email=?').get(signup.email);
    assert.equal(ana.role,'employee');assert.equal(ana.admission_status,'pending');
    // Only Master may review unassigned requests; it assigns a team and role.
    const team='team-'+randomUUID();
    await db.prepare('INSERT INTO teams(id,name,is_active,created_at,updated_at) VALUES(?,?,1,?,?)')
      .run(team,'Equipe de testes',new Date().toISOString(),new Date().toISOString());
    const reviewed=await call('POST',`/users/access-requests/${ana.id}/decision`,{decision:'approve',role:'employee',team_id:team},master);
    assert.equal(reviewed.status,200,JSON.stringify(reviewed.data));
    assert.equal((await db.prepare('SELECT admission_status FROM users WHERE id=?').get(ana.id)).admission_status,'active');
    login=await call('POST','/auth/login',{email:signup.email,password:signup.password});
    assert.equal(login.status,200);assert.equal(login.data.user.force_2fa_setup,true);
    assert.equal((await call('GET','/tasks',undefined,login.cookie)).status,403);
    assert.equal((await call('GET','/auth/2fa/status',undefined,login.cookie)).status,200);
    const anaSession=login.cookie;
    const anaSetup=await call('POST','/auth/2fa/setup',{},anaSession);
    assert.equal(anaSetup.status,200,JSON.stringify(anaSetup.data));
    const anaVerified=await call('POST','/auth/2fa/verify',{challenge_id:anaSetup.data.challenge_id,code:generateTotp(anaSetup.data.manual_key)},anaSession);
    assert.equal(anaVerified.status,200,JSON.stringify(anaVerified.data));
    assert.equal((await call('GET','/tasks',undefined,anaSession)).status,200);
    // Add an explicitly delegated TI administrator, without global governance.
    const key='TI-Secret#123456789';const secret='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    const hash=await bcrypt.hash(key,4);
    await db.prepare(`INSERT INTO users(id,name,email,password,role,is_active,admission_status,
      totp_secret_encrypted,totp_enabled) VALUES('ti','Admin TI','ti@example.com',?,'admin',1,'active',?,1)`)
      .run(hash,encryptSecret(secret,TOTP_PURPOSE));
    await db.prepare(`INSERT INTO admin_capabilities(user_id,configure_ai,manage_users,manage_tasks,manage_teams,view_metrics,updated_at)
      VALUES('ti',1,1,0,0,0,?)`).run(new Date().toISOString());
    // Delegation requires both explicit capability and an active team scope.
    await db.prepare(`INSERT INTO team_members(team_id,user_id,membership_role,added_at) VALUES(?,?,'leader',?)`)
      .run(team,'ti',new Date().toISOString());
    const tiLogin=await call('POST','/auth/login',{email:'ti@example.com',password:key,totp_code:generateTotp(secret)});
    assert.equal(tiLogin.status,200,JSON.stringify(tiLogin.data));
    assert.equal((await call('GET','/admin/overview',undefined,tiLogin.cookie)).status,403);
    const tiMetrics=await call('GET','/performance/ranking',undefined,tiLogin.cookie);
    assert.equal(tiMetrics.status,200);
    assert.ok(tiMetrics.data.every(entry=>entry.id==='ti'), 'Admin sem view_metrics não vê métricas de terceiros');

    assert.equal((await call('POST','/tasks',{title:'Sem permissão',assignee_id:ana.id,validator_id:'qualquer'},tiLogin.cookie)).status,403);
    assert.equal((await call('GET','/admin/ai',undefined,tiLogin.cookie)).status,200);
    // A autorização específica do Gemini é delegável ao TI; políticas globais não.
    assert.equal((await call('PATCH','/admin/ai',{ai_privacy_approved:true},tiLogin.cookie)).status,200);
    assert.equal((await call('PATCH','/admin/policies',{session_duration_hours:4},tiLogin.cookie)).status,403);
    assert.equal((await call('PATCH','/admin/ai',{ai_model:'gemini-2.5-flash'},tiLogin.cookie)).status,200);
    assert.equal((await call('POST','/admin/users/'+ana.id+'/2fa/reset',{},tiLogin.cookie)).status,200);
    assert.equal((await call('GET','/tasks',undefined,anaSession)).status,401);
    assert.equal((await db.prepare('SELECT totp_enabled,force_2fa_setup FROM users WHERE id=?').get(ana.id)).force_2fa_setup,1);
    assert.equal((await call('POST','/admin/users/ti/2fa/reset',{},tiLogin.cookie)).status,400);
    const masterId=(await db.prepare("SELECT id FROM users WHERE role='admin_master'").get()).id;
    assert.equal((await call('POST',`/admin/users/${masterId}/2fa/reset`,{},tiLogin.cookie)).status,409);
    assert.equal((await call('PATCH',`/admin/users/${ana.id}/role`,{role:'admin_master'},tiLogin.cookie)).status,403);
    assert.equal((await call('PATCH',`/admin/users/${ana.id}/role`,{role:'admin_master'},master)).status,400);
    assert.equal((await db.prepare("SELECT count(*) n FROM users WHERE role='admin_master'").get()).n,1);
  }finally{
    await runtime.close();fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});
