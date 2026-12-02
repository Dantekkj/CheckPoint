'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-audit-v11-'));
Object.assign(process.env,{
 DB_PATH:path.join(temporary,'audit.sqlite'),BACKUP_DIR:path.join(temporary,'backups'),
 UPLOAD_DIR:path.join(temporary,'uploads'),JWT_SECRET:randomBytes(48).toString('hex'),
 CHECKPOINT_MASTER_KEY:randomBytes(32).toString('base64'),NODE_ENV:'test'
});
delete process.env.CHECKPOINT_AUTO_OWNER;
const db=require('../src/database');
const {startServer}=require('../src/app');
const {provisionOwner}=require('../src/services/owner-bootstrap');
const {generateTotp}=require('../src/services/two-factor');
function jar(){return {};}
function capture(j,res){for(const cookie of res.headers.getSetCookie?.()||[]){const pair=cookie.split(';')[0],i=pair.indexOf('=');if(i<0)continue;if(pair.slice(i+1))j[pair.slice(0,i)]=pair.slice(i+1);else delete j[pair.slice(0,i)];}}
async function call(base,method,url,data,j){const h={};if(j&&Object.keys(j).length)h.cookie=Object.entries(j).map(([k,v])=>`${k}=${v}`).join('; ');if(data!==undefined)h['content-type']='application/json';const resp=await fetch(base+url,{method,headers:h,body:data===undefined?undefined:JSON.stringify(data)});if(j)capture(j,resp);const text=await resp.text();let body;try{body=JSON.parse(text)}catch{body={raw:text}};return {status:resp.status,body};}
async function enroll(base,email,password){const j=jar();let r=await call(base,'POST','/auth/login',{email,password},j);assert.equal(r.status,200,JSON.stringify(r.body));r=await call(base,'POST','/auth/2fa/setup',{},j);assert.equal(r.status,200,JSON.stringify(r.body));let v=await call(base,'POST','/auth/2fa/verify',{challenge_id:r.body.challenge_id,code:generateTotp(r.body.manual_key)},j);assert.equal(v.status,200,JSON.stringify(v.body));v=await call(base,'PATCH','/auth/change-password',{current_password:password,new_password:password+'-updated!'},j);assert.equal(v.status,200,JSON.stringify(v.body));return j;}
async function expectCode(result,status,label){assert.equal(result.status,status,`${label} -> ${JSON.stringify(result.body)}`);}

test('auditoria v11.4: setup 2FA reaproveita QR por 20min, vínculos órfãos, hierarquia e calendário multi-mês',async()=>{
 const server=await startServer({host:'127.0.0.1',port:0});const base=`http://127.0.0.1:${server.server.address().port}/api`;
 try{
  const lines=[];await provisionOwner(db,{emit:x=>lines.push(x)});
  const masterPassword=lines.find(x=>x.includes('Senha temporária:')).split('Senha temporária: ')[1];
  const master=jar();
  await expectCode(await call(base,'POST','/auth/login',{email:'admin@checkpoint.com',password:masterPassword},master),200,'login Master');
  const first=await call(base,'POST','/auth/2fa/setup',{},master);await expectCode(first,200,'primeiro QR');
  // O relógio de autenticação foi movido 15 minutos para trás, mas o desafio
  // pendente ainda está válido até 20 minutos após seu início.
  await db.prepare('UPDATE auth_sessions SET authenticated_at=? WHERE user_id=(SELECT id FROM users WHERE role=?)').run(new Date(Date.now()-15*60*1000).toISOString(),'admin_master');
  for(let n=0;n<6;n++){
   const again=await call(base,'POST','/auth/2fa/setup',{},master);await expectCode(again,200,'QR reaberto '+n);
   assert.equal(again.body.challenge_id,first.body.challenge_id);
   assert.equal(again.body.manual_key,first.body.manual_key);
  }
  await expectCode(await call(base,'POST','/auth/2fa/verify',{challenge_id:first.body.challenge_id,code:generateTotp(first.body.manual_key)},master),200,'confirmar 2FA aos 15min');
  await expectCode(await call(base,'PATCH','/auth/change-password',{current_password:masterPassword,new_password:masterPassword+'-updated!'},master),200,'trocar senha Master');
  const create=async(name,email,role,admin_area,team_id)=>{
    const result=await call(base,'POST','/users',{name,email,role,generate_password:true,...(admin_area?{admin_area}:{}),...(team_id?{team_id}:{})},master);
    await expectCode(result,201,'criar '+name);return result.body;
  };
  const guest=await create('Convidado de Demonstração','guest-audit@example.test','guest');
  const directory=await call(base,'GET','/extensions',undefined,master);
  await expectCode(directory,200,'ramais');
  assert.ok(!directory.body.some(x=>x.user_id===guest.user.id),'Convidados não podem aparecer entre contatos operacionais');
  await expectCode(await call(base,'POST','/extensions/messages',{
    to_user_id:guest.user.id,content:'Mensagem para teste de convidado'
  },master),400,'Não enviar mensagem a convidado que não pode ler');
  const form=new FormData();form.set('title','Documento de teste');form.set('recipient_id',guest.user.id);
  form.set('file',new Blob(['%PDF-1.4\n%teste\n'],{type:'application/pdf'}),'teste.pdf');
  const response=await fetch(base+'/documents',{
    method:'POST',body:form,headers:{cookie:Object.entries(master).map(([k,v])=>`${k}=${v}`).join('; ')}
  });
  assert.equal(response.status,400,'Não enviar documento a convidado que não consegue acessar documentos');
  await expectCode(await call(base,'POST','/calendar/events',{
    title:'Reunião fechada',event_type:'meeting',visibility:'participants',
    participants:[guest.user.id],starts_at:'2026-11-12T10:00',ends_at:'2026-11-12T11:00'
  },master),400,'Não convidar conta de demonstração para evento interno');
  const ranking=await call(base,'GET','/performance/ranking',undefined,master);
  await expectCode(ranking,200,'ranking');
  assert.ok(!ranking.body.some(x=>x.id===guest.user.id),'Convidado não deve entrar nas métricas de produtividade');
  const it=await create('Admin de Tecnologia','ti-audit@example.test','admin','ti');
  const com=await create('Admin Comercial','com-audit@example.test','admin','comercial');
  const itJar=await enroll(base,it.user.email,it.temporary_password);
  // Simula o mesmo navegador que já validou ambas as contas e alterna de uma
  // para outra. A confiança de A não deve desaparecer quando B faz login.
  const switching={...master,...itJar,checkpoint_session:master.checkpoint_session};
  await expectCode(await call(base,'POST','/auth/logout',{},switching),200,'Sair do Master');
  const switchedIT=await call(base,'POST','/auth/login',{email:it.user.email,password:it.temporary_password+'-updated!'},switching);
  await expectCode(switchedIT,200,'Voltar ao TI sem repetir 2FA');
  assert.equal(switchedIT.body.require_2fa,false,'TI tem confiança recente independente');
  assert.equal(switchedIT.body.user.auth_complete,true);
  assert.equal(switchedIT.body.user.can_configure_ai,1);
  await expectCode(await call(base,'POST','/auth/logout',{},switching),200,'Sair do TI');
  const switchedMaster=await call(base,'POST','/auth/login',{email:'admin@checkpoint.com',password:masterPassword+'-updated!'},switching);
  await expectCode(switchedMaster,200,'Voltar ao Master sem repetir 2FA');
  assert.equal(switchedMaster.body.require_2fa,false,'Master preserva confiança individual');
  assert.equal(switchedMaster.body.user.auth_complete,true);
  Object.assign(master,switching);
  const team=await call(base,'POST','/admin/teams',{name:'Equipe TI'},itJar);await expectCode(team,201,'TI cria equipe');
  const unassigned=await create('Sem Equipe','sem-equipe@example.test','employee');
  const assigned=await call(base,'PATCH',`/users/${unassigned.user.id}/work-profile`,{team_id:team.body.id},itJar);
  await expectCode(assigned,200,'TI vincula funcionário sem equipe');
  const roles=await db.prepare('SELECT membership_role FROM team_members WHERE team_id=? AND user_id=?').get(team.body.id,unassigned.user.id);
  assert.equal(roles.membership_role,'member');
  const otherTeam=await call(base,'POST','/admin/teams',{name:'Equipe Comercial'},master);await expectCode(otherTeam,201,'Master cria equipe comercial');
  const otherUser=await create('Pessoa Comercial','pessoa-comercial@example.test','employee',null,otherTeam.body.id);
  await expectCode(await call(base,'PATCH',`/users/${otherUser.user.id}/work-profile`,{team_id:team.body.id},itJar),403,'TI não movimenta colega de outro departamento');
  const unassigned2=await create('Sem Equipe Dois','sem-equipe2@example.test','employee');
  await expectCode(await call(base,'PUT',`/admin/teams/${team.body.id}/members/${unassigned2.user.id}`,{membership_role:'member'},itJar),200,'TI adiciona funcionário órfão por equipes');
  const manager=await create('Gestor TI','gestor-ti@example.test','manager',null,team.body.id);
  const mgrJar=await enroll(base,manager.user.email,manager.temporary_password);
  const createdReq=await call(base,'POST','/requests',{title:'Pedido para Gestor TI',description:'Verificar hierarquia',recipient_id:manager.user.id},master);
  await expectCode(createdReq,201,'Master envia solicitação ao Gestor');
  const accepted=await call(base,'POST',`/requests/${createdReq.body.id}/route`,{action:'accept'},mgrJar);await expectCode(accepted,200,'Gestor aceita solicitação');
  await expectCode(await call(base,'POST',`/requests/${createdReq.body.id}/convert`,{assignee_id:it.user.id,validator_id:unassigned.user.id,priority:'medium'},mgrJar),403,'Gestor não impõe tarefa a Admin via solicitação');
  const masterId=(await db.prepare("SELECT id FROM users WHERE role='admin_master'").get()).id;
  const itRequest=await call(base,'POST','/requests',{title:'Outra solicitação',description:'Não delegar ao dono',recipient_id:it.user.id},master);
  await expectCode(itRequest,201,'Master envia ao TI');
  await expectCode(await call(base,'POST',`/requests/${itRequest.body.id}/route`,{action:'accept'},itJar),200,'TI aceita');
  await expectCode(await call(base,'POST',`/requests/${itRequest.body.id}/convert`,{assignee_id:masterId,validator_id:unassigned.user.id,priority:'medium'},itJar),403,'Admin não impõe tarefa ao Master via solicitação');
  const invalid=await call(base,'POST','/calendar/events',{title:'Data inválida',starts_at:'2027-02-31T10:00',ends_at:'2027-02-31T11:00',event_type:'meeting',visibility:'everyone'},master);
  await expectCode(invalid,400,'Calendário rejeita dia impossível');
  const event=await call(base,'POST','/calendar/events',{title:'Reunião entre meses',starts_at:'2026-11-30T23:00',ends_at:'2026-12-01T01:00',event_type:'meeting',visibility:'everyone'},master);
  await expectCode(event,201,'Criar evento entre meses');
  for(const month of ['2026-11','2026-12']){
    const result=await call(base,'GET',`/calendar/events?month=${month}`,undefined,master);
    await expectCode(result,200,'Listar mês '+month);
    assert.ok(result.body.events.some(x=>x.title==='Reunião entre meses'),'Evento deve aparecer em '+month);
  }
  assert.equal((await db.prepare('PRAGMA integrity_check').get()).integrity_check,'ok');
  assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).length,0);
 }finally{await server.close();fs.rmSync(temporary,{recursive:true,force:true});}
});
