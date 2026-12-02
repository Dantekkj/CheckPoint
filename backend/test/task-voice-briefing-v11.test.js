'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomBytes}=require('node:crypto');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-task-voice-'));
Object.assign(process.env,{
 DB_PATH:path.join(temp,'test.sqlite'),BACKUP_DIR:path.join(temp,'backups'),UPLOAD_DIR:path.join(temp,'uploads'),
 JWT_SECRET:randomBytes(48).toString('hex'),CHECKPOINT_MASTER_KEY:randomBytes(32).toString('base64'),NODE_ENV:'test'
});
const db=require('../src/database');
const {startServer}=require('../src/app');
const {provisionOwner}=require('../src/services/owner-bootstrap');
const {generateTotp}=require('../src/services/two-factor');
function saveCookie(jar,response){for(const cookie of response.headers.getSetCookie?.()||[]){
 const part=cookie.split(';')[0],at=part.indexOf('=');if(at<0)continue;
 if(part.slice(at+1))jar[part.slice(0,at)]=part.slice(at+1);else delete jar[part.slice(0,at)];
}}
async function request(base,route,method='GET',payload,jar={}){
 const headers={};if(Object.keys(jar).length)headers.cookie=Object.entries(jar).map(([k,v])=>`${k}=${v}`).join('; ');
 if(payload!==undefined&&!(payload instanceof FormData))headers['content-type']='application/json';
 const response=await fetch(base+'/api'+route,{method,headers,body:payload===undefined?undefined:payload instanceof FormData?payload:JSON.stringify(payload)});
 saveCookie(jar,response);
 const type=response.headers.get('content-type')||'';
 const data=type.includes('application/json')?await response.json():Buffer.from(await response.arrayBuffer());
 return {status:response.status,data,headers:response.headers};
}
async function activate(base,email,password){
 const jar={};let r=await request(base,'/auth/login','POST',{email,password},jar);assert.equal(r.status,200,JSON.stringify(r.data));
 r=await request(base,'/auth/2fa/setup','POST',{},jar);assert.equal(r.status,200,JSON.stringify(r.data));
 const verified=await request(base,'/auth/2fa/verify','POST',{challenge_id:r.data.challenge_id,code:generateTotp(r.data.manual_key)},jar);
 assert.equal(verified.status,200,JSON.stringify(verified.data));
 r=await request(base,'/auth/change-password','PATCH',{current_password:password,new_password:password+'-Nova!'},jar);
 assert.equal(r.status,200,JSON.stringify(r.data));return jar;
}
test('a tarefa grava áudio/transcrição junto dos dados, permite ouvir por participante e impede acesso anônimo',async()=>{
 const app=await startServer({host:'127.0.0.1',port:0});
 const base=`http://127.0.0.1:${app.server.address().port}`;
 try{
  const lines=[];await provisionOwner(db,{emit:msg=>lines.push(msg)});
  const password=lines.find(s=>s.includes('Senha temporária:')).split('Senha temporária: ')[1];
  const owner=await activate(base,'admin@checkpoint.com',password);
  const user=await request(base,'/users','POST',{name:'Executora',email:'exec@example.com',role:'employee',generate_password:true},owner);
  assert.equal(user.status,201,JSON.stringify(user.data));
  const employeeId=user.data.user.id;
  const employee=await activate(base,'exec@example.com',user.data.temporary_password);
  const login=await request(base,'/auth/me','GET',undefined,owner);
  assert.equal(login.status,200,JSON.stringify(login.data));
  const masterId=login.data.user?.id || login.data.id;
  assert.ok(masterId);
  const bytes=Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from('ftypM4A '),Buffer.alloc(100)]);
  const form=new FormData();form.set('title','Tarefa falada');form.set('description','Descrição sugerida pela IA');
  form.set('assignee_id',employeeId);form.set('validator_id',masterId);form.set('priority','high');
  form.set('voice_transcript','Revise o projeto e entregue amanhã.');
  form.set('audio',new Blob([bytes],{type:'audio/m4a'}),'minha-voz.m4a');
  const created=await request(base,'/tasks','POST',form,owner);
  assert.equal(created.status,201,JSON.stringify(created.data));
  const task=await request(base,`/tasks/${created.data.id}`,'GET',undefined,employee);
  assert.equal(task.status,200,JSON.stringify(task.data));
  const briefing=task.data.comments.find(c=>c.type==='voice_briefing');
  assert.ok(briefing,'O briefing por voz deve aparecer nos detalhes');
  assert.equal(briefing.content,'Revise o projeto e entregue amanhã.');
  assert.equal(briefing.attachments.length,1);
  const mediaUrl=`/tasks/${created.data.id}/attachments/${briefing.attachments[0].id}`;
  const audio=await request(base,mediaUrl,'GET',undefined,employee);
  assert.equal(audio.status,200);
  assert.match(audio.headers.get('content-type')||'',/^audio\/mp4/);
  assert.match(audio.headers.get('content-disposition')||'',/inline/i);
  assert.deepEqual(audio.data,bytes);
  const publicAudio=await request(base,mediaUrl);
  assert.equal(publicAudio.status,401);
  const invalid=new FormData();invalid.set('title','sem transcrição');invalid.set('assignee_id',masterId);invalid.set('validator_id',masterId);
  invalid.set('audio',new Blob([bytes],{type:'audio/m4a'}),'sem-texto.m4a');
  const reject=await request(base,'/tasks','POST',invalid,owner);
  assert.equal(reject.status,400,'Não criar uma tarefa com áudio sem a transcrição');
 }finally{await app.close();fs.rmSync(temp,{recursive:true,force:true});}
});
