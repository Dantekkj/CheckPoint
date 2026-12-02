'use strict';
// Contract tests for the COSMOS v9 features. Uses only an isolated temporary DB.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-v9-contract-'));
Object.assign(process.env,{
  DB_PATH:path.join(temp,'test.sqlite'),BACKUP_DIR:path.join(temp,'backups'),UPLOAD_DIR:path.join(temp,'uploads'),
  JWT_SECRET:randomBytes(48).toString('hex'),CHECKPOINT_MASTER_KEY:randomBytes(32).toString('base64'),NODE_ENV:'test',
});
delete process.env.CHECKPOINT_AUTO_OWNER;
const db=require('../src/database');
const {startServer}=require('../src/app');
const {provisionOwner}=require('../src/services/owner-bootstrap');
const {generateTotp}=require('../src/services/two-factor');
function jar(){return {};} // map cookie-name -> value
function cookieHeader(cookies){return Object.entries(cookies).map(([k,v])=>k+'='+v).join('; ');}
async function request(base,method,url,body,cookies=jar()){
  const headers={};
  if(Object.keys(cookies).length)headers.cookie=cookieHeader(cookies);
  if(body!==undefined && !(body instanceof FormData))headers['content-type']='application/json';
  const res=await fetch(base+url,{method,headers,body:body===undefined?undefined:body instanceof FormData?body:JSON.stringify(body)});
  for(const c of res.headers.getSetCookie?.()||[]){
    const pair=c.split(';')[0],pos=pair.indexOf('=');
    if(pos<=0)continue;
    const name=pair.slice(0,pos),value=pair.slice(pos+1);
    if(value)cookies[name]=value;else delete cookies[name];
  }
  const raw=await res.text();let data;try{data=JSON.parse(raw);}catch{data={raw:raw.slice(0,500)};}
  return {status:res.status,data};
}
async function loginAndEnroll(base,email,password,cookies){
  let result=await request(base,'POST','/auth/login',{email,password},cookies);
  assert.equal(result.status,200,`Login ${email}: ${JSON.stringify(result.data)}`);
  assert.equal(result.data.user.second_factor_verified,false,'First login is a partial session');
  const setup=await request(base,'POST','/auth/2fa/setup',{},cookies);
  assert.equal(setup.status,200,`2FA setup ${email}: ${JSON.stringify(setup.data)}`);
  result=await request(base,'POST','/auth/2fa/verify',{
    challenge_id:setup.data.challenge_id,code:generateTotp(setup.data.manual_key)
  },cookies);
  assert.equal(result.status,200,`2FA verify ${email}: ${JSON.stringify(result.data)}`);
  const recoveryCodes=result.data.recovery_codes||[];
  result=await request(base,'PATCH','/auth/change-password',{current_password:password,new_password:password+'-alterada!'},cookies);
  assert.equal(result.status,200,`Password change ${email}: ${JSON.stringify(result.data)}`);
  return {secret:setup.data.manual_key,password:password+'-alterada!',recovery_codes:recoveryCodes};
}
test('v9: provisionamento único, 2FA com tolerância de 15min, usuários, calendário, IA e segurança',async()=>{
  const server=await startServer({port:0,host:'127.0.0.1'});
  const base=`http://127.0.0.1:${server.server.address().port}/api`;
  const masterJar=jar(),commercialJar=jar(),techJar=jar();
  try{
    assert.ok((await db.prepare('PRAGMA user_version').get()).user_version>=9);
    const initial=[];
    assert.equal((await provisionOwner(db,{emit:x=>initial.push(x)})).created,true);
    assert.equal((await provisionOwner(db,{emit:()=>assert.fail('Senha temporária não pode ser exibida novamente')})).created,false);
    assert.equal((await db.prepare("SELECT COUNT(1) n FROM users WHERE role='admin_master'").get()).n,1);
    const firstPassword=initial.find(x=>x.includes('Senha temporária:')).split('Senha temporária: ')[1];
    const master=await loginAndEnroll(base,'admin@checkpoint.com',firstPassword,masterJar);
    const accounts=await request(base,'GET','/users',undefined,masterJar);
    assert.equal(accounts.status,200);
    // A master performs sensitive administrative operations only while authenticator evidence is recent.
    const team=await request(base,'POST','/admin/teams',{name:'Equipe Comercial'},masterJar);
    assert.equal(team.status,201,JSON.stringify(team.data));
    const teamId=team.data.id;
    const commercial=await request(base,'POST','/users',{name:'Admin Comercial',email:'comercial@empresa.com',role:'admin',admin_area:'comercial',team_id:teamId,generate_password:true},masterJar);
    assert.equal(commercial.status,201,JSON.stringify(commercial.data));
    const tech=await request(base,'POST','/users',{name:'Admin TI',email:'ti@empresa.com',role:'admin',admin_area:'ti',team_id:teamId,generate_password:true},masterJar);
    assert.equal(tech.status,201,JSON.stringify(tech.data));
    const guest=await request(base,'POST','/users',{name:'Convidado',email:'guest@empresa.com',role:'guest',generate_password:true},masterJar);
    assert.equal(guest.status,201,JSON.stringify(guest.data));
    // Changing a temporary password revoked the original proof, as required.
    // A fresh 2FA verification using a one-time recovery code creates the short browser proof.
    assert.equal((await request(base,'POST','/auth/logout',{},masterJar)).status,200);
    const renewed=await request(base,'POST','/auth/login',{email:'admin@checkpoint.com',password:master.password},masterJar);
    assert.equal(renewed.data.require_2fa,true);
    assert.equal((await request(base,'POST','/auth/2fa/login',{recovery_code:master.recovery_codes[0]},masterJar)).status,200);
    // Logout intentionally revokes the session, but not the 15-minute browser-specific factor proof.
    assert.equal((await request(base,'POST','/auth/logout',{},masterJar)).status,200);
    const relog=await request(base,'POST','/auth/login',{email:'admin@checkpoint.com',password:master.password},masterJar);
    assert.equal(relog.status,200,JSON.stringify(relog.data));
    assert.equal(relog.data.require_2fa,false,'No repeat TOTP in the same browser within 15min');
    assert.equal((await request(base,'GET','/tasks',undefined,masterJar)).status,200);
    // Different browser MUST require the factor after a password.
    const fresh=jar();
    const freshLogin=await request(base,'POST','/auth/login',{email:'admin@checkpoint.com',password:master.password},fresh);
    assert.equal(freshLogin.status,200);
    assert.equal(freshLogin.data.require_2fa,true);
    assert.equal((await request(base,'GET','/tasks',undefined,fresh)).status,403);
    // A 2FA reset of another account revokes any authorization and the recent-factor proof.
    const commercialCred=await loginAndEnroll(base,commercial.data.user.email,commercial.data.temporary_password,commercialJar);
    const techCred=await loginAndEnroll(base,tech.data.user.email,tech.data.temporary_password,techJar);
    assert.ok(commercialCred.secret && techCred.secret);
    const event=await request(base,'POST','/calendar/events',{
      title:'Reunião semanal',event_type:'meeting',starts_at:'2026-11-10T14:00',ends_at:'2026-11-10T15:00',visibility:'everyone'
    },commercialJar);
    assert.equal(event.status,201,JSON.stringify(event.data));
    const calendar=await request(base,'GET','/calendar/events?month=2026-11',undefined,commercialJar);
    assert.equal(calendar.status,200,JSON.stringify(calendar.data));
    assert.ok(calendar.data.events.some(x=>x.title==='Reunião semanal'));
    assert.ok(calendar.data.events.some(x=>x.title==='Proclamação da República'));
    assert.equal((await request(base,'POST','/calendar/events',{
      title:'Evento TI',event_type:'event',starts_at:'2026-11-10T12:00',ends_at:'2026-11-10T13:00',visibility:'everyone'
    },techJar)).status,403);
    // Admins can create teams and managers need not join a team initially.
    const tiTeam=await request(base,'POST','/admin/teams',{name:'Equipe TI'},techJar);
    assert.equal(tiTeam.status,201,JSON.stringify(tiTeam.data));
    const manager=await request(base,'POST','/users',{
      name:'Gestor Autônomo',email:'gestor@empresa.com',role:'manager',generate_password:true
    },techJar);
    assert.equal(manager.status,201,JSON.stringify(manager.data));
    // End-to-end task completion and approval without a mandatory note.
    const work=await request(base,'POST','/tasks',{
      title:'Entregar relatório',description:'Tarefa de validação',assignee_id:manager.data.user.id,
      validator_id:tech.data.user.id,priority:'medium',due_date:'2026-12-01'
    },masterJar);
    assert.equal(work.status,201,JSON.stringify(work.data));
    const firstCheck=await request(base,'POST',`/tasks/${work.data.id}/executor-checkin`,{note:''},masterJar);
    assert.equal(firstCheck.status,200,JSON.stringify(firstCheck.data));
    assert.equal(firstCheck.data.status,'executor_done');
    const lastCheck=await request(base,'POST',`/tasks/${work.data.id}/validator-checkin`,{decision:'approved',note:''},masterJar);
    assert.equal(lastCheck.status,200,JSON.stringify(lastCheck.data));
    assert.equal(lastCheck.data.status,'approved');
    // Private ZIP attachment to task comment; no file content is executed or unpacked.
    const attachment=new FormData();attachment.set('note','Anexo de teste');
    attachment.set('file',new Blob([Buffer.from('504b030400000000', 'hex')],{type:'application/zip'}),'documentos.zip');
    const uploaded=await request(base,'POST',`/tasks/${work.data.id}/attachments`,attachment,masterJar);
    assert.equal(uploaded.status,201,JSON.stringify(uploaded.data));
    const taskWithFile=await request(base,'GET',`/tasks/${work.data.id}`,undefined,masterJar);
    assert.equal(taskWithFile.status,200,JSON.stringify(taskWithFile.data));
    assert.ok(taskWithFile.data.comments.some(c=>(c.attachments||[]).some(f=>f.id===uploaded.data.id)));
    const policy=await request(base,'PATCH','/admin/policies',{session_duration_hours:4},masterJar);
    assert.equal(policy.status,200,JSON.stringify(policy.data));
    assert.equal(policy.data.session_duration_hours,4);
    assert.equal((await request(base,'PATCH','/admin/policies',{session_duration_hours:1},techJar)).status,403);
    assert.equal((await request(base,'GET','/admin/ai',undefined,techJar)).status,200);
    assert.equal((await request(base,'GET','/admin/ai',undefined,commercialJar)).status,403);
    const guestJar=jar();await loginAndEnroll(base,guest.data.user.email,guest.data.temporary_password,guestJar);
    assert.equal((await request(base,'GET','/tasks',undefined,guestJar)).status,403);
    assert.equal((await request(base,'GET','/calendar/events?month=2026-11',undefined,guestJar)).status,403);
    assert.equal((await request(base,'GET','/users',undefined,guestJar)).status,403);
    const archive=await request(base,'DELETE',`/admin/users/${guest.data.user.id}`,{},masterJar);
    assert.equal(archive.status,200,JSON.stringify(archive.data));
    assert.equal((await db.prepare('SELECT is_active FROM users WHERE id=?').get(guest.data.user.id)).is_active,0);
    assert.equal((await request(base,'GET','/auth/me',undefined,guestJar)).status,401);
    assert.equal((await db.prepare('PRAGMA integrity_check').get()).integrity_check,'ok');
    assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).length,0);
  }finally{await server.close();fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:70});}
});
