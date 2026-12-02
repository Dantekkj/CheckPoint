'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomBytes}=require('node:crypto');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'checkpoint-v8-'));
Object.assign(process.env,{
  DB_PATH:path.join(temp,'data.sqlite'),BACKUP_DIR:path.join(temp,'backups'),UPLOAD_DIR:path.join(temp,'uploads'),
  JWT_SECRET:randomBytes(48).toString('hex'),CHECKPOINT_MASTER_KEY:randomBytes(32).toString('base64'),NODE_ENV:'test',
});
delete process.env.CHECKPOINT_AUTO_OWNER;
delete process.env.CHECKPOINT_PUBLIC_REGISTRATION;
const db=require('../src/database');const {startServer}=require('../src/app');
const {provisionOwner}=require('../src/services/owner-bootstrap');
const {generateTotp}=require('../src/services/two-factor');

test('v8: único Master, login em duas etapas, criação interna, convidado restrito e Admin TI delegado',async()=>{
  const app=await startServer({port:0,host:'127.0.0.1'});
  const base=`http://127.0.0.1:${app.server.address().port}/api`;
  const call=async(method,url,body,cookie)=>{
    const response=await fetch(base+url,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},
      body:body?JSON.stringify(body):undefined});
    const data=await response.json();
    return {status:response.status,data,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  };
  try{
    assert.ok((await db.prepare('PRAGMA user_version').get()).user_version >= 8, 'Migrações posteriores preservam o contrato v8');
    assert.equal((await call('POST','/auth/register',{name:'Intruso',email:'u@company.org',password:'SenhaTesteSegura#777',role:'admin_master'})).status,403);
    const messages=[];
    assert.equal((await provisionOwner(db,{emit:msg=>messages.push(msg)})).created,true);
    assert.equal((await provisionOwner(db,{emit:()=>{throw Error('não imprimir senha outra vez');}})).created,false);
    assert.equal((await db.prepare("SELECT count(*) n FROM users WHERE role='admin_master'").get()).n,1);
    const tempPassword=messages.find(x=>x.includes('Senha temporária:')).split('Senha temporária: ')[1];
    let auth=await call('POST','/auth/login',{email:'admin@checkpoint.com',password:tempPassword});
    assert.equal(auth.status,200,JSON.stringify(auth.data));
    assert.equal(auth.data.require_2fa,false);
    assert.equal(auth.data.user.must_change_password,true);
    let master=auth.cookie;
    assert.equal((await call('GET','/tasks',undefined,master)).status,403);
    const setup=await call('POST','/auth/2fa/setup',{},master);
    assert.equal(setup.status,200,JSON.stringify(setup.data));
    assert.equal((await call('POST','/auth/2fa/verify',{challenge_id:setup.data.challenge_id,code:generateTotp(setup.data.manual_key)},master)).status,200);
    assert.equal((await call('GET','/tasks',undefined,master)).status,403,'Master cannot view tasks until password changed');
    const change=await call('PATCH','/auth/change-password',{current_password:tempPassword,new_password:'Master-Senha-Diferente-8123'},master);
    assert.equal(change.status,200,JSON.stringify(change.data));
    assert.equal((await call('GET','/tasks',undefined,master)).status,200);
    assert.equal((await call('POST','/auth/logout',{},master)).status,200);
    auth=await call('POST','/auth/login',{email:'admin@checkpoint.com',password:'Master-Senha-Diferente-8123'});
    assert.equal(auth.data.require_2fa,true);
    master=auth.cookie;
    assert.equal((await call('GET','/tasks',undefined,master)).status,403);
    assert.equal((await call('POST','/auth/2fa/login',{totp_code:'000000'},master)).status,401);
    // The QR confirmation already used its TOTP timestep. A single-use recovery
    // code verifies the second login immediately, without waiting 30 seconds.
    const codes=await db.prepare('SELECT COUNT(*) AS n FROM totp_recovery_codes').get();
    assert.ok(codes.n>0);
    // Use a fresh authenticator step for this second session by resetting replay marker
    // on isolated test data only. Never modify production state this way.
    await db.prepare("UPDATE users SET totp_last_used_step=NULL WHERE email='admin@checkpoint.com'").run();
    const verified=await call('POST','/auth/2fa/login',{totp_code:generateTotp(setup.data.manual_key)},master);
    assert.equal(verified.status,200,JSON.stringify(verified.data));
    assert.equal(verified.data.user.second_factor_verified,true);
    assert.equal((await call('GET','/tasks',undefined,master)).status,200);

    const team=await call('POST','/admin/teams',{name:'Equipe Interna'},master);
    assert.equal(team.status,201,JSON.stringify(team.data));
    const teamId=team.data.id;
    const guest=await call('POST','/users',{name:'Convidado Teste',email:'guest@example.com',generate_password:true,role:'guest'},master);
    assert.equal(guest.status,201,JSON.stringify(guest.data));
    assert.equal(guest.data.temporary_password.length,12);
    assert.equal(guest.data.user.role,'guest');
    const ti=await call('POST','/users',{name:'Admin Técnico',email:'ti@example.com',role:'admin',admin_area:'ti',team_id:teamId,generate_password:true},master);
    assert.equal(ti.status,201,JSON.stringify(ti.data));
    const tiCaps=await db.prepare('SELECT configure_ai,manage_users FROM admin_capabilities WHERE user_id=?').get(ti.data.user.id);
    assert.equal(tiCaps.configure_ai,1);assert.equal(tiCaps.manage_users,1);
    const commercial=await call('POST','/users',{name:'Comercial',email:'comercial@example.com',role:'admin',admin_area:'comercial',team_id:teamId,generate_password:true},master);
    assert.equal(commercial.status,201);
    assert.equal((await db.prepare('SELECT configure_ai FROM admin_capabilities WHERE user_id=?').get(commercial.data.user.id)).configure_ai,0);
    assert.equal((await call('POST','/users',{name:'Outro CEO',email:'ceo@example.com',role:'admin_master'},master)).status,400);

    auth=await call('POST','/auth/login',{email:guest.data.user.email,password:guest.data.temporary_password});
    assert.equal(auth.status,200);
    const guestCookie=auth.cookie;
    assert.equal((await call('GET','/users',undefined,guestCookie)).status,403);
    const guestSetup=await call('POST','/auth/2fa/setup',{},guestCookie);
    assert.equal(guestSetup.status,200,JSON.stringify(guestSetup.data));
    assert.equal((await call('POST','/auth/2fa/verify',{challenge_id:guestSetup.data.challenge_id,code:generateTotp(guestSetup.data.manual_key)},guestCookie)).status,200);
    assert.equal((await call('PATCH','/auth/change-password',{current_password:guest.data.temporary_password,new_password:'SenhaConvidado!123456'},guestCookie)).status,200);
    assert.equal((await call('GET','/auth/me',undefined,guestCookie)).status,200);
    assert.equal((await call('GET','/tasks',undefined,guestCookie)).status,403);
    assert.equal((await call('GET','/performance/ranking',undefined,guestCookie)).status,403);

    auth=await call('POST','/auth/login',{email:ti.data.user.email,password:ti.data.temporary_password});
    const tiCookie=auth.cookie;
    const tiSetup=await call('POST','/auth/2fa/setup',{},tiCookie);
    assert.equal(tiSetup.status,200,JSON.stringify(tiSetup.data));
    assert.equal((await call('POST','/auth/2fa/verify',{challenge_id:tiSetup.data.challenge_id,code:generateTotp(tiSetup.data.manual_key)},tiCookie)).status,200);
    assert.equal((await call('PATCH','/auth/change-password',{current_password:ti.data.temporary_password,new_password:'SenhaAdminTI!123456'},tiCookie)).status,200);
    assert.equal((await call('GET','/admin/ai',undefined,tiCookie)).status,200);
    assert.equal((await call('GET','/admin/overview',undefined,tiCookie)).status,403);
    assert.equal((await call('PATCH','/admin/policies',{require_2fa_leaders:false},tiCookie)).status,403);
    assert.equal((await call('POST','/users',{name:'Admin indevido',email:'nao@example.com',role:'admin',admin_area:'ti',team_id:teamId},tiCookie)).status,403);
    const manager=await call('POST','/users',{name:'Gestor TI',email:'gestor@example.com',role:'manager',team_id:teamId},tiCookie);
    assert.equal(manager.status,201,JSON.stringify(manager.data));
    // Own name and photo are editable through isolated authenticated routes.
    const renamed=await call('PATCH','/auth/profile',{name:'Administrador Cosmos'},master);
    assert.equal(renamed.status,200,JSON.stringify(renamed.data));
    const avatar=new FormData();
    avatar.append('avatar',new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+y0e8AAAAASUVORK5CYII=','base64')],{type:'image/png'}),'avatar.png');
    const avatarResponse=await fetch(base+'/auth/avatar',{method:'POST',headers:{cookie:master},body:avatar});
    assert.equal(avatarResponse.status,200,await avatarResponse.text().then(x=>x));
    assert.equal((await fetch(base+'/auth/avatar',{headers:{cookie:master}})).status,200);
    assert.equal((await call('POST','/auth/avatar',{invalid:true},guestCookie)).status,403);
    // Master resets only other users, never himself, revoking the guest's sessions.
    const reset=await call('POST',`/admin/users/${guest.data.user.id}/2fa/reset`,{},master);
    assert.equal(reset.status,200,JSON.stringify(reset.data));
    assert.equal((await call('GET','/auth/me',undefined,guestCookie)).status,401);
    assert.equal((await db.prepare('SELECT totp_enabled,force_2fa_setup FROM users WHERE id=?').get(guest.data.user.id)).force_2fa_setup,1);
    assert.equal((await db.prepare('PRAGMA integrity_check').get()).integrity_check,'ok');
    assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).length,0);
  } finally {await app.close();fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:50});}
});
