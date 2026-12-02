'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-v10-safe-'));
Object.assign(process.env,{DB_PATH:path.join(temp,'test.sqlite'),BACKUP_DIR:path.join(temp,'backups'),UPLOAD_DIR:path.join(temp,'uploads'),
  JWT_SECRET:randomBytes(48).toString('hex'),CHECKPOINT_MASTER_KEY:randomBytes(32).toString('base64'),NODE_ENV:'test'});
const db=require('../src/database');
const {startServer}=require('../src/app');
const {provisionOwner}=require('../src/services/owner-bootstrap');
const {generateTotp}=require('../src/services/two-factor');
const {normalizeDraft}=require('../src/services/ai-drafts');
function cookies(){return {};}
function copyCookie(jar,response){for(const item of response.headers.getSetCookie?.()||[]){const part=item.split(';')[0],pos=part.indexOf('=');if(pos>=0){if(part.slice(pos+1))jar[part.slice(0,pos)]=part.slice(pos+1);else delete jar[part.slice(0,pos)];}}}
async function call(base,method,resource,body,jar){const h={};if(jar&&Object.keys(jar).length)h.cookie=Object.entries(jar).map(([k,v])=>`${k}=${v}`).join('; ');if(body!==undefined)h['content-type']='application/json';const r=await fetch(base+resource,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body)});if(jar)copyCookie(jar,r);const txt=await r.text();let data;try{data=JSON.parse(txt)}catch{data={raw:txt.slice(0,250)}}return {status:r.status,data};}
async function setupMaster(base){
  const output=[];const first=await provisionOwner(db,{emit:value=>output.push(value)});
  assert.equal(first.created,true);assert.equal((await provisionOwner(db,{emit:()=>assert.fail('Senha do Master exibida novamente')})).created,false);
  const pass=output.find(x=>x.includes('Senha temporária:')).split('Senha temporária: ')[1];
  const jar=cookies();
  assert.equal((await call(base,'POST','/auth/login',{email:'admin@checkpoint.com',password:pass},jar)).status,200);
  const qr=await call(base,'POST','/auth/2fa/setup',{},jar);assert.equal(qr.status,200,JSON.stringify(qr.data));
  const verified=await call(base,'POST','/auth/2fa/verify',{challenge_id:qr.data.challenge_id,code:generateTotp(qr.data.manual_key)},jar);
  assert.equal(verified.status,200,JSON.stringify(verified.data));
  assert.equal((await call(base,'PATCH','/auth/change-password',{current_password:pass,new_password:'Outra-Senha-Master-123!'},jar)).status,200);
  return jar;
}
test('v10: criação de Admin, consentimento persistente, tarefas pessoais e limites de acesso',async()=>{
  const app=await startServer({port:0,host:'127.0.0.1'});const base=`http://127.0.0.1:${app.server.address().port}/api`;
  try{
    assert.ok((await db.prepare('PRAGMA user_version').get()).user_version >= 10, 'Migrações posteriores preservam o contrato v10');
    const jar=await setupMaster(base);
    const state=await call(base,'GET','/ai/consent',undefined,jar);
    assert.equal(state.status,200);assert.equal(state.data.approved,false);
    assert.equal((await call(base,'POST','/ai/draft',{kind:'task',text:'Fazer revisão amanhã'},jar)).status,403);
    assert.equal((await call(base,'POST','/ai/consent',{accept:false},jar)).status,400);
    const approval=await call(base,'POST','/ai/consent',{accept:true},jar);
    assert.equal(approval.status,200);assert.equal(approval.data.approved,true);
    assert.equal((await call(base,'GET','/ai/consent',undefined,jar)).data.approved,true);
    // Gemini returns only a draft to the editor: the application must not create
    // tasks/events merely because the AI generated JSON.
    await db.prepare('UPDATE organization_policies SET ai_enabled=1,ai_privacy_approved=1 WHERE id=1').run();
    process.env.GEMINI_API_KEY='teste-chavedeAPI-que-nao-sai-do-ambiente';
    const fetchOriginal=global.fetch;
    let aiCalls=0;
    global.fetch=async(url,options)=>{
      if(String(url).startsWith('https://generativelanguage.googleapis.com')){
        aiCalls++;
        assert.equal(options.headers['x-goog-api-key'],process.env.GEMINI_API_KEY);
        assert.equal(options.method,'POST');
        assert.ok(!String(url).includes(process.env.GEMINI_API_KEY));
        const input=JSON.parse(options.body).contents[0].parts[0].text;
        const draft=input.includes('YYYY-MM-DDTHH:mm')
          ? {title:'Reunião para revisar metas',event_type:'meeting',starts_at:'2026-11-09T10:00',ends_at:'2026-11-09T11:00'}
          : {title:'Estudar inglês',priority:'high',description:'Revisar conteúdo',due_date:'2026-11-09'};
        return {ok:true,text:async()=>JSON.stringify({candidates:[{content:{parts:[{text:JSON.stringify(draft)}]}}]})};
      }
      return fetchOriginal(url,options);
    };
    try{
      const draftTask=await call(base,'POST','/ai/draft',{kind:'task',text:'Estudar inglês amanhã'},jar);
      assert.equal(draftTask.status,200,JSON.stringify(draftTask.data));
      assert.equal(draftTask.data.draft.title,'Estudar inglês');
      const draftEvent=await call(base,'POST','/ai/draft',{kind:'calendar',text:'Reunião amanhã 10h'},jar);
      assert.equal(draftEvent.status,200,JSON.stringify(draftEvent.data));
      assert.equal(draftEvent.data.draft.event_type,'meeting');
      assert.equal(aiCalls,2);
      assert.equal((await db.prepare('SELECT COUNT(1) n FROM tasks').get()).n,0);
      assert.equal((await db.prepare('SELECT COUNT(1) n FROM calendar_events').get()).n,0);
    }finally{global.fetch=fetchOriginal;delete process.env.GEMINI_API_KEY;}
    // Even when login TOTP is older than ten minutes, the fully authenticated Master
    // can create another Admin through the explicit confirmation UI, without repeating 2FA.
    const masterId=(await db.prepare("SELECT id FROM users WHERE role='admin_master'").get()).id;
    await db.prepare('UPDATE auth_sessions SET second_factor_at=? WHERE user_id=?')
      .run(new Date(Date.now()-12*60*1000).toISOString(),masterId);
    const created=await call(base,'POST','/users',{name:'Admin TI Teste',email:'admin-ti@teste.com',admin_area:'ti',role:'admin',generate_password:true},jar);
    assert.equal(created.status,201,JSON.stringify(created.data));
    assert.equal(created.data.user.role,'admin');assert.equal(created.data.temporary_password.length,12);
    assert.equal((await call(base,'POST','/users',{name:'Outro dono',email:'outro@teste.com',role:'admin_master'},jar)).status,400);
    const selfTask=await call(base,'POST','/tasks',{title:'Estudar inglês',description:'Praticar gramática',
      assignee_id:masterId,validator_id:masterId,priority:'high',due_date:null},jar);
    assert.equal(selfTask.status,201,JSON.stringify(selfTask.data));assert.equal(selfTask.data.is_personal,1);
    const done=await call(base,'POST',`/tasks/${selfTask.data.id}/executor-checkin`,{note:''},jar);
    assert.equal(done.status,200,JSON.stringify(done.data));assert.equal(done.data.status,'approved');
    assert.equal((await call(base,'POST',`/tasks/${selfTask.data.id}/validator-checkin`,{decision:'approved',note:''},jar)).status,409);
    assert.equal((await db.prepare('SELECT completed_at FROM tasks WHERE id=?').get(selfTask.data.id)).completed_at!==null,true);
    // An Admin with global metrics does not see someone else's personal task.
    const adminJar=cookies();
    assert.equal((await call(base,'POST','/auth/login',{email:created.data.user.email,password:created.data.temporary_password},adminJar)).status,200);
    const adminSetup=await call(base,'POST','/auth/2fa/setup',{},adminJar);
    assert.equal(adminSetup.status,200,JSON.stringify(adminSetup.data));
    assert.equal((await call(base,'POST','/auth/2fa/verify',{challenge_id:adminSetup.data.challenge_id,code:generateTotp(adminSetup.data.manual_key)},adminJar)).status,200);
    assert.equal((await call(base,'PATCH','/auth/change-password',{current_password:created.data.temporary_password,new_password:'Senha-AdminTI-Unica-123!'},adminJar)).status,200);
    const otherTasks=await call(base,'GET','/tasks',undefined,adminJar);
    assert.equal(otherTasks.status,200,JSON.stringify(otherTasks.data));
    assert.ok(!otherTasks.data.some(t=>t.id===selfTask.data.id),'Personal task must stay private');
    assert.equal((await call(base,'GET',`/tasks/${selfTask.data.id}`,undefined,adminJar)).status,404);
    const adminSelf=await call(base,'POST','/tasks',{title:'Atualizar configuração',
      assignee_id:created.data.user.id,validator_id:created.data.user.id,priority:'low'},adminJar);
    assert.equal(adminSelf.status,201,JSON.stringify(adminSelf.data));
    assert.equal(adminSelf.data.is_personal,1);
    assert.equal((await call(base,'GET',`/tasks/${adminSelf.data.id}`,undefined,jar)).status,404,"Master cannot open another user's private tasks");
    assert.equal((await call(base,'POST',`/tasks/${adminSelf.data.id}/executor-checkin`,{note:''},adminJar)).data.status,'approved');
    const ranking=await call(base,'GET','/performance/ranking',undefined,jar);
    assert.equal(ranking.status,200);assert.equal(ranking.data.find(x=>x.id===masterId).approved,0,'Personal task does not count as team approval');
    const other=await call(base,'POST','/tasks',{title:'Tarefa falsa para outro',assignee_id:created.data.user.id,validator_id:created.data.user.id,priority:'low'},jar);
    assert.equal(other.status,400,JSON.stringify(other.data));
    const rev=await call(base,'DELETE','/ai/consent',undefined,jar);assert.equal(rev.status,200);
    assert.equal((await call(base,'GET','/ai/consent',undefined,jar)).data.approved,false);
    assert.equal((await call(base,'POST','/ai/draft',{kind:'task',text:'Outra tarefa'},jar)).status,403);
    assert.equal((await db.prepare('PRAGMA integrity_check').get()).integrity_check,'ok');
    assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).length,0);
  }finally{await app.close();fs.rmSync(temp,{recursive:true,force:true});}
});
test('v10: rascunhos IA são estritamente validados e não criam dados',()=>{
  assert.deepEqual(normalizeDraft('task',{title:'Minha tarefa',priority:'critical',due_date:'2026-12-25'}),{
    title:'Minha tarefa',description:'',priority:'critical',due_date:'2026-12-25'});
  assert.throws(()=>normalizeDraft('task',{title:'Teste',due_date:'2026-02-31'}));
  assert.deepEqual(normalizeDraft('calendar',{title:'Reunião',event_type:'meeting',starts_at:'2026-11-08T10:00',ends_at:'2026-11-08T11:00'}),{
    title:'Reunião',description:'',event_type:'meeting',starts_at:'2026-11-08T10:00',ends_at:'2026-11-08T11:00'});
  assert.throws(()=>normalizeDraft('calendar',{title:'Reunião',starts_at:'2026-11-08T11:00',ends_at:'2026-11-08T10:00'}));
});
