'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-v11-safe-'));
Object.assign(process.env,{DB_PATH:path.join(tmp,'test.sqlite'),BACKUP_DIR:path.join(tmp,'backups'),UPLOAD_DIR:path.join(tmp,'uploads'),JWT_SECRET:randomBytes(48).toString('hex'),CHECKPOINT_MASTER_KEY:randomBytes(32).toString('base64'),NODE_ENV:'test'});
delete process.env.CHECKPOINT_AUTO_OWNER;
const db=require('../src/database');
const {startServer}=require('../src/app');
const {provisionOwner}=require('../src/services/owner-bootstrap');
const {generateTotp}=require('../src/services/two-factor');
const factor=require('../src/services/recent-2fa');
function jar(){return {};}
function capture(j,res){for(const header of res.headers.getSetCookie?.()||[]){const pair=header.split(';')[0],i=pair.indexOf('=');if(i<0)continue; if(pair.slice(i+1))j[pair.slice(0,i)]=pair.slice(i+1);else delete j[pair.slice(0,i)];}}
async function call(base,method,url,data,j){const headers={};if(j&&Object.keys(j).length)headers.cookie=Object.entries(j).map(([k,v])=>`${k}=${v}`).join('; ');if(data!==undefined)headers['content-type']='application/json';const res=await fetch(base+url,{method,headers,body:data===undefined?undefined:JSON.stringify(data)});if(j)capture(j,res);const body=await res.json();return {status:res.status,data:body};}
async function enroll(base,email,password){const cookie=jar();let out=await call(base,'POST','/auth/login',{email,password},cookie);assert.equal(out.status,200,JSON.stringify(out.data));out=await call(base,'POST','/auth/2fa/setup',{},cookie);assert.equal(out.status,200,JSON.stringify(out.data));const verify=await call(base,'POST','/auth/2fa/verify',{challenge_id:out.data.challenge_id,code:generateTotp(out.data.manual_key)},cookie);assert.equal(verify.status,200,JSON.stringify(verify.data));const next=password+'-nova!';out=await call(base,'PATCH','/auth/change-password',{current_password:password,new_password:next},cookie);assert.equal(out.status,200,JSON.stringify(out.data));return {cookie,next};}
test('v11: encaminhar/aceitar solicitação e validar por funcionário + admin final',async()=>{
 const app=await startServer({port:0,host:'127.0.0.1'});const base=`http://127.0.0.1:${app.server.address().port}/api`;
 try{
  assert.ok((await db.prepare('PRAGMA user_version').get()).user_version >= 11, 'Migrações posteriores preservam o contrato v11');
  assert.equal(factor.TTL_MS,25*60*1000);
  const output=[];await provisionOwner(db,{emit:x=>output.push(x)});const masterPass=output.find(x=>x.includes('Senha temporária:')).split('Senha temporária: ')[1];
  const master=await enroll(base,'admin@checkpoint.com',masterPass);
  const masterId=(await db.prepare("SELECT id FROM users WHERE role='admin_master'").get()).id;
  async function create(name,email,role,admin_area){const res=await call(base,'POST','/users',{name,email,role,...(admin_area?{admin_area}:{}),generate_password:true},master.cookie);assert.equal(res.status,201,JSON.stringify(res.data));return {id:res.data.user.id,email:res.data.user.email,password:res.data.temporary_password};}
  const it=await create('Admin TI','ti@test.local','admin','ti');
  const commercial=await create('Admin Comercial','comercial@test.local','admin','comercial');
  const outsider=await create('Admin sem relação com o pedido','outro-admin@test.local','admin','ti');
  const guest=await create('Convidado sem acesso','convidado@test.local','guest');
  const worker=await create('Funcionario Executor','executor@test.local','employee');
  const reviewer=await create('Funcionario Validador','validador@test.local','employee');
  const commercialSession=await enroll(base,commercial.email,commercial.password);
  const itSession=await enroll(base,it.email,it.password);
  const outsiderSession=await enroll(base,outsider.email,outsider.password);
  const workerSession=await enroll(base,worker.email,worker.password);
  const reviewerSession=await enroll(base,reviewer.email,reviewer.password);
  assert.equal((await call(base,'POST','/requests',{title:'Não pode enviar para Convidado',description:'Teste',recipient_id:guest.id},master.cookie)).status,400);
  const created=await call(base,'POST','/requests',{title:'Fazer revisão de entregas',description:'Revisar o site em duas etapas',recipient_id:commercial.id,priority:'medium'},master.cookie);
  assert.equal(created.status,201,JSON.stringify(created.data));
  const id=created.data.id;
  assert.equal((await call(base,'GET',`/requests/${id}`,undefined,outsiderSession.cookie)).status,404,'Admin não envolvido não pode ler solicitação');
  const outsideList=await call(base,'GET','/requests',undefined,outsiderSession.cookie);
  assert.equal(outsideList.status,200);
  assert.ok(!outsideList.data.some(x=>x.id===id),'Lista não deve revelar pedido fora do escopo');
  assert.equal((await call(base,'POST',`/requests/${id}/convert`,{assignee_id:worker.id,validator_id:reviewer.id,final_validator_id:commercial.id},commercialSession.cookie)).status,409,'Não deve converter antes do aceite');
  const forwarded=await call(base,'POST',`/requests/${id}/route`,{action:'forward',target_id:it.id},commercialSession.cookie);
  assert.equal(forwarded.status,200,JSON.stringify(forwarded.data));
  assert.equal(forwarded.data.recipient_id,it.id);
  assert.equal((await call(base,'GET',`/requests/${id}`,undefined,commercialSession.cookie)).status,200,'Destinatário anterior continua vendo histórico');
  assert.equal((await call(base,'GET',`/requests/${id}`,undefined,itSession.cookie)).status,200);
  const accepted=await call(base,'POST',`/requests/${id}/route`,{action:'accept'},itSession.cookie);
  assert.equal(accepted.status,200,JSON.stringify(accepted.data));assert.equal(accepted.data.status,'reviewing');
  const converted=await call(base,'POST',`/requests/${id}/convert`,{assignee_id:worker.id,validator_id:reviewer.id,final_validator_id:commercial.id},itSession.cookie);
  assert.equal(converted.status,201,JSON.stringify(converted.data));
  const task=converted.data.task;assert.equal(task.final_validator_id,commercial.id);
  const check=await call(base,'POST',`/tasks/${task.id}/executor-checkin`,{note:''},workerSession.cookie);
  assert.equal(check.status,200,JSON.stringify(check.data));assert.equal(check.data.status,'executor_done');
  const first=await call(base,'POST',`/tasks/${task.id}/validator-checkin`,{decision:'approved',note:''},reviewerSession.cookie);
  assert.equal(first.status,200,JSON.stringify(first.data));assert.equal(first.data.status,'final_review');
  assert.equal((await call(base,'POST',`/tasks/${task.id}/final-checkin`,{decision:'approved'},itSession.cookie)).status,403,'Admin pode consultar, mas só o validador final pode aprovar');
  const final=await call(base,'POST',`/tasks/${task.id}/final-checkin`,{decision:'approved',note:''},commercialSession.cookie);
  assert.equal(final.status,200,JSON.stringify(final.data));assert.equal(final.data.status,'approved');
  const personal=await call(base,'POST','/tasks',{title:'Tarefa pessoal do Master',assignee_id:masterId,validator_id:masterId,priority:'low'},master.cookie);
  assert.equal(personal.status,201,JSON.stringify(personal.data));
  assert.equal((await call(base,'GET',`/tasks/${personal.data.id}`,undefined,itSession.cookie)).status,200,'Admin pode consultar tarefa pessoal');
  assert.equal((await call(base,'GET',`/tasks/${personal.data.id}`,undefined,workerSession.cookie)).status,404,'Funcionário não pode consultar tarefa alheia');
  assert.equal((await db.prepare('PRAGMA integrity_check').get()).integrity_check,'ok');
  assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).length,0);
 }finally{await app.close();fs.rmSync(tmp,{force:true,recursive:true});}
});
