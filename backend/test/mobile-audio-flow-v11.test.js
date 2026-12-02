'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomBytes}=require('node:crypto');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-mobile-audio-'));
Object.assign(process.env,{
  DB_PATH:path.join(temp,'test.sqlite'),BACKUP_DIR:path.join(temp,'backups'),UPLOAD_DIR:path.join(temp,'uploads'),
  JWT_SECRET:randomBytes(48).toString('hex'),CHECKPOINT_MASTER_KEY:randomBytes(32).toString('base64'),NODE_ENV:'test',
});
const db=require('../src/database');
const {startServer}=require('../src/app');
const {provisionOwner}=require('../src/services/owner-bootstrap');
const {generateTotp}=require('../src/services/two-factor');
function saveCookie(jar,response){
  for(const cookie of response.headers.getSetCookie?.()||[]){const part=cookie.split(';')[0],index=part.indexOf('=');
    if(index>0){if(part.slice(index+1))jar[part.slice(0,index)]=part.slice(index+1);else delete jar[part.slice(0,index)];}}
}
async function req(base,url,method='GET',payload,jar={}){
  const headers={};if(Object.keys(jar).length)headers.cookie=Object.entries(jar).map(([k,v])=>`${k}=${v}`).join('; ');
  if(payload!==undefined&&!(payload instanceof FormData))headers['content-type']='application/json';
  const response=await fetch(`${base}/api${url}`,{method,headers,body:payload===undefined?undefined:payload instanceof FormData?payload:JSON.stringify(payload)});
  saveCookie(jar,response);
  const type=response.headers.get('content-type')||'';
  const data=type.includes('application/json')?await response.json():await response.arrayBuffer();
  return {status:response.status,data};
}
async function activate(base,email,password){
  const jar={};const login=await req(base,'/auth/login','POST',{email,password},jar);
  assert.equal(login.status,200,JSON.stringify(login.data));
  const setup=await req(base,'/auth/2fa/setup','POST',{},jar);assert.equal(setup.status,200,JSON.stringify(setup.data));
  const verified=await req(base,'/auth/2fa/verify','POST',{challenge_id:setup.data.challenge_id,code:generateTotp(setup.data.manual_key)},jar);
  assert.equal(verified.status,200,JSON.stringify(verified.data));
  const changed=await req(base,'/auth/change-password','PATCH',{current_password:password,new_password:password+'-Nova!'},jar);
  assert.equal(changed.status,200,JSON.stringify(changed.data));
  return jar;
}

test('mobile: authenticated users can send, play and protect M4A selected from Android audio picker',async()=>{
  const app=await startServer({host:'127.0.0.1',port:0});
  const base=`http://127.0.0.1:${app.server.address().port}`;
  try{
    const output=[];await provisionOwner(db,{emit:message=>output.push(message)});
    const password=output.find(m=>m.includes('Senha temporária:')).split('Senha temporária: ')[1];
    const master=await activate(base,'admin@checkpoint.com',password);
    const created=await req(base,'/users','POST',{name:'Usuário Mobile',email:'mobile@example.com',role:'employee',generate_password:true},master);
    assert.equal(created.status,201,JSON.stringify(created.data));
    const worker=await activate(base,'mobile@example.com',created.data.temporary_password);
    const m4a=Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from('ftypM4A '),Buffer.alloc(36)]);
    const data=new FormData();data.set('to_user_id',created.data.user.id);
    data.set('audio',new Blob([m4a],{type:'audio/m4a'}),'voz-do-celular.m4a');
    const sent=await req(base,'/extensions/messages/audio','POST',data,master);
    assert.equal(sent.status,201,JSON.stringify(sent.data));
    assert.equal(sent.data.message_type,'audio');
    const played=await req(base,`/extensions/messages/${sent.data.id}/audio`,'GET',undefined,worker);
    assert.equal(played.status,200,JSON.stringify(played.data));
    assert.ok(Buffer.from(played.data).equals(m4a));
    const anonymous=await req(base,`/extensions/messages/${sent.data.id}/audio`);
    assert.equal(anonymous.status,401);
    const spoof=new FormData();spoof.set('to_user_id',created.data.user.id);
    spoof.set('audio',new Blob([Buffer.from('dangerous fake')],{type:'audio/m4a'}),'fake.m4a');
    const rejected=await req(base,'/extensions/messages/audio','POST',spoof,master);
    assert.equal(rejected.status,400);
  }finally{await app.close();fs.rmSync(temp,{recursive:true,force:true});}
});
