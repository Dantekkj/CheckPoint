'use strict';
// Regression: assigning a manager to a team must persist leadership and appear
// in the admin directory. Dashboard APIs must remain readable for managers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cosmos-team-v11-'));
Object.assign(process.env, {
  DB_PATH:path.join(temporary,'cosmos.sqlite'),BACKUP_DIR:path.join(temporary,'backups'),
  UPLOAD_DIR:path.join(temporary,'uploads'),JWT_SECRET:randomBytes(48).toString('hex'),
  CHECKPOINT_MASTER_KEY:randomBytes(32).toString('base64'),NODE_ENV:'test',
});
delete process.env.CHECKPOINT_AUTO_OWNER;
const db = require('../src/database');
const {startServer} = require('../src/app');
const {provisionOwner} = require('../src/services/owner-bootstrap');
const {generateTotp} = require('../src/services/two-factor');

const newJar=()=>({});
function capture(jar, response) {
  for (const cookie of response.headers.getSetCookie?.()||[]) {
    const pair=cookie.split(';')[0]; const at=pair.indexOf('=');
    if(at===-1)continue;
    if(pair.slice(at+1)) jar[pair.slice(0,at)]=pair.slice(at+1);
    else delete jar[pair.slice(0,at)];
  }
}
async function call(base,method,url,data,jar,host) {
  const headers={};
  if(jar&&Object.keys(jar).length)headers.cookie=Object.entries(jar).map(([key,value])=>`${key}=${value}`).join('; ');
  if(data!==undefined)headers['content-type']='application/json';
  if(host)headers.host=host;
  const res=await fetch(base+url,{method,headers,body:data===undefined?undefined:JSON.stringify(data)});
  if(jar)capture(jar,res);
  const body=await res.json();
  return {status:res.status,body};
}
async function enroll(base,email,password){
  const jar=newJar();
  let x=await call(base,'POST','/auth/login',{email,password},jar);
  assert.equal(x.status,200,JSON.stringify(x.body));
  x=await call(base,'POST','/auth/2fa/setup',{},jar);
  assert.equal(x.status,200,JSON.stringify(x.body));
  const verified=await call(base,'POST','/auth/2fa/verify',{challenge_id:x.body.challenge_id,code:generateTotp(x.body.manual_key)},jar);
  assert.equal(verified.status,200,JSON.stringify(verified.body));
  const changed=await call(base,'PATCH','/auth/change-password',{current_password:password,new_password:password+'-updated!'},jar);
  assert.equal(changed.status,200,JSON.stringify(changed.body));
  return jar;
}

test('v11.3: vínculos reais persistem, gestor recebe liderança e dashboard responde como no celular',async()=>{
  const app=await startServer({host:'127.0.0.1',port:0});
  const base=`http://127.0.0.1:${app.server.address().port}/api`;
  try{
    const messages=[];
    await provisionOwner(db,{emit:value=>messages.push(value)});
    const pass=messages.find(x=>x.includes('Senha temporária:')).split('Senha temporária: ')[1];
    const master=await enroll(base,'admin@checkpoint.com',pass);
    const ti=await call(base,'POST','/admin/teams',{name:'TI'},master);
    const comercial=await call(base,'POST','/admin/teams',{name:'Comercial'},master);
    assert.equal(ti.status,201,JSON.stringify(ti.body));
    assert.equal(comercial.status,201,JSON.stringify(comercial.body));
    const manager=await call(base,'POST','/users',{name:'Gestor da equipe',email:'gestor-teste@exemplo.com',role:'manager',generate_password:true},master);
    assert.equal(manager.status,201,JSON.stringify(manager.body));
    const managerId=manager.body.user.id;
    const managerJar=await enroll(base,'gestor-teste@exemplo.com',manager.body.temporary_password);

    // Before being assigned to any team, managers still have a valid dashboard.
    // The API must return an EMPTY scope, not a 403 or a 500.
    for(const endpoint of ['/tasks','/users','/requests','/tasks/activity','/performance/ranking','/performance/weekly']){
      const reply=await call(base,'GET',endpoint,undefined,managerJar,'192.168.15.6:5173');
      assert.equal(reply.status,200,`Gestor sem equipe ${endpoint}: ${JSON.stringify(reply.body)}`);
    }

    const assigned=await call(base,'PATCH',`/users/${managerId}/work-profile`,{department:'TI',team_id:ti.body.id},master);
    assert.equal(assigned.status,200,JSON.stringify(assigned.body));
    let userList=await call(base,'GET','/users?include_inactive=true',undefined,master);
    assert.equal(userList.status,200,JSON.stringify(userList.body));
    let actual=userList.body.find(u=>u.id===managerId);
    assert.deepEqual(actual.teams.map(t=>t.name),['TI']);
    assert.equal(actual.teams[0].role,'leader');

    // A membership from an earlier role must be upgraded on explicit assignment.
    await db.prepare('INSERT INTO team_members(team_id,user_id,membership_role,added_by,added_at) VALUES(?,?,?,?,?)')
      .run(comercial.body.id,managerId,'member',managerId,new Date().toISOString());
    assert.equal((await call(base,'PATCH',`/users/${managerId}/work-profile`,{team_id:comercial.body.id},master)).status,200);
    userList=await call(base,'GET','/users?include_inactive=true',undefined,master);
    actual=userList.body.find(u=>u.id===managerId);
    assert.deepEqual(actual.teams.map(t=>t.name),['Comercial','TI']);
    assert.ok(actual.teams.every(t=>t.role==='leader'));
    assert.equal((await db.prepare('PRAGMA integrity_check').get()).integrity_check,'ok');

    for(const endpoint of ['/tasks','/users','/requests','/tasks/activity','/performance/ranking','/performance/weekly']){
      const reply=await call(base,'GET',endpoint,undefined,managerJar,'192.168.15.6:5173');
      assert.equal(reply.status,200,`${endpoint}: ${JSON.stringify(reply.body)}`);
    }
    const health=await call(base,'GET','/health');
    assert.equal(health.status,200);
  }finally{
    await app.close();
    fs.rmSync(temporary,{recursive:true,force:true});
  }
});
