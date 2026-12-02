'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const bcrypt = require('bcryptjs');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'checkpoint-requests-test-'));
process.env.DB_PATH = path.join(temp, 'test.sqlite');
process.env.BACKUP_DIR = path.join(temp, 'backups');
process.env.UPLOAD_DIR = path.join(temp, 'uploads');
process.env.JWT_SECRET = 'test-only-isolated-secret-requests-123456789';
process.env.NODE_ENV = 'test';
process.env.AI_PROVIDER = 'none';
process.env.TRANSCRIPTION_PROVIDER = 'none';
delete process.env.APP_ORIGIN;
const db = require('../src/database');
const { startServer } = require('../src/app');
const { validateSuggestion } = require('../src/services/ai');
let instance, base;
const cookies = {};

async function call(user, url, method = 'GET', body) {
  const multipart = body instanceof FormData;
  const response = await fetch(base + '/api' + url, {
    method, headers: { ...(cookies[user] ? { Cookie: cookies[user] } : {}), ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? (multipart ? body : JSON.stringify(body)) : undefined
  });
  const isJSON = response.headers.get('content-type')?.includes('application/json');
  return { status:response.status, data:isJSON ? await response.json() : await response.text(), response };
}
function docForm(recipient='receiver', content='Documento privado de teste.', mime='text/plain', filename='test.txt') {
  const form = new FormData();
  form.set('title','Documento privado'); form.set('recipient_id',recipient);
  form.set('file',new Blob([content],{type:mime}),filename);
  return form;
}
test.before(async () => {
  instance = await startServer({port:0,host:'127.0.0.1'});
  base = 'http://127.0.0.1:' + instance.server.address().port;
  const password = await bcrypt.hash('testpassword',4);
  for (const [id,role] of [['leader','leader'],['sender','member'],['receiver','member'],['outsider','member']]) {
    await db.prepare('INSERT INTO users(id,name,email,password,role) VALUES(?,?,?,?,?)').run(id,id,id+'@test.local',password,role);
    const result = await call(null,'/auth/login','POST',{email:id+'@test.local',password:'testpassword'});
    assert.equal(result.status,200);
    cookies[id] = result.response.headers.get('set-cookie').split(';')[0];
  }
});
test.after(async () => {
  if (instance) await instance.close(); else await db.close();
  const resolved = path.resolve(temp);
  if (!resolved.startsWith(path.resolve(os.tmpdir()) + path.sep + 'checkpoint-requests-test-')) throw new Error('Unsafe test cleanup target');
  fs.rmSync(resolved,{recursive:true,force:true,maxRetries:3,retryDelay:100});
});

test('manual request, private attachment, response/history, leader-only conversion and requester task tracking', async () => {
  const form = new FormData();
  form.set('title','Corrigir acesso ao relatório'); form.set('description','Preciso acessar o relatório mensal.');
  form.set('recipient_id','receiver'); form.set('category','access'); form.set('checklist',JSON.stringify(['Verificar permissão']));
  form.append('attachments',new Blob(['Informações privadas'],{type:'text/plain'}),'contexto.txt');
  const created = await call('sender','/requests','POST',form);
  assert.equal(created.status,201); const id = created.data.id;
  assert.equal(created.data.status,'submitted');
  assert.deepEqual(created.data.checklist,['Verificar permissão']);
  assert.equal((await call('outsider','/requests/'+id)).status,404);
  assert.equal((await call('outsider','/requests')).data.some(r=>r.id===id),false);
  let detail = (await call('sender','/requests/'+id)).data;
  assert.equal(detail.history.length,1);
  assert.equal(detail.attachments.length,1);
  assert.equal(detail.attachments[0].file_path,undefined);
  const attachment = `/requests/${id}/attachments/${detail.attachments[0].id}/download`;
  assert.equal((await call('outsider',attachment)).status,404);
  assert.equal((await call('receiver',attachment)).data,'Informações privadas');
  assert.equal((await call('sender',`/requests/${id}/respond`,'POST',{status:'reviewing',message:'Contornar responsável'})).status,403);
  assert.equal((await call('receiver',`/requests/${id}/respond`,'POST',{status:'needs_info',message:'Qual relatório?'})).status,200);
  const reply = await call('sender',`/requests/${id}/respond`,'POST',{message:'Relatório de novembro.'});
  assert.equal(reply.data.status,'submitted');
  assert.equal((await call('receiver',`/requests/${id}/convert`,'POST',{assignee_id:'sender',validator_id:'receiver'})).status,403);
  assert.equal((await call('leader',`/requests/${id}/convert`,'POST',{assignee_id:'sender',validator_id:'sender'})).status,400);
  const converted = await call('leader',`/requests/${id}/convert`,'POST',{assignee_id:'sender',validator_id:'receiver'});
  assert.equal(converted.status,201); assert.equal(converted.data.task.status,'pending');
  assert.equal((await call('leader',`/requests/${id}/convert`,'POST',{assignee_id:'sender',validator_id:'receiver'})).status,409);
  detail = (await call('sender','/requests/'+id)).data;
  assert.equal(detail.status,'converted'); assert.equal(detail.task_status,'pending'); assert.equal(detail.history.length,4);
  assert.equal((await call('outsider','/search?q=relatório')).data.requests.length,0);
  assert.equal((await call('sender','/search?q=relatório')).data.requests.length,1);
});

test('audio can be attached without configured AI; consent and honest unavailable responses', async () => {
  const status = (await call('sender','/ai/status')).data;
  assert.equal(status.assistant.available,false); assert.equal(status.transcription.available,false);
  assert.equal((await call('sender','/ai/suggest','POST',{text:'Preciso de acesso'})).status,400);
  assert.equal((await call('sender','/ai/suggest','POST',{text:'Preciso de acesso',consent:true})).status,503);
  const audio = Buffer.from('1a45dfa30000000000000000','hex');
  const form = new FormData(); form.set('title','Pedido com áudio'); form.set('description','Áudio em anexo'); form.set('recipient_id','receiver');
  form.append('attachments',new Blob([audio],{type:'audio/webm;codecs=opus'}),'gravacao.webm');
  assert.equal((await call('sender','/requests','POST',form)).status,201);
  const transcribe = new FormData(); transcribe.set('audio',new Blob([audio],{type:'audio/webm'}),'gravacao.webm'); transcribe.set('consent','true');
  assert.equal((await call('sender','/ai/transcribe','POST',transcribe)).status,503);
});

test('document private download, signatures, rejection, bad uploads, validation and no orphan files', async () => {
  const created = await call('sender','/documents','POST',docForm()); assert.equal(created.status,201);
  const id = created.data.id;
  assert.equal(created.data.file_path,undefined);
  assert.equal((await call('outsider',`/documents/${id}/download`)).status,404);
  assert.equal((await call(null,`/documents/${id}/download`)).status,401);
  assert.equal((await call('receiver',`/documents/${id}/download`)).data,'Documento privado de teste.');
  assert.equal((await call('receiver',`/documents/${id}/preview`)).status,200);
  assert.equal((await call('outsider','/search?q=Documento')).data.documents.length,0);
  assert.equal((await call('sender',`/documents/${id}/sign`,'PATCH',{signature:'signed'})).status,400);
  assert.equal((await call('sender',`/documents/${id}/sign`,'PATCH',{signature:'typed:Nome do Remetente'})).data.status,'pending_signature');
  assert.equal((await call('receiver',`/documents/${id}/sign`,'PATCH',{signature:'typed:Nome do Destinatário'})).data.status,'signed');
  assert.equal((await call('receiver',`/documents/${id}/reject`,'PATCH',{})).status,409);
  assert.equal((await call('sender',`/documents/${id}/sign`,'PATCH',{signature:'typed:Nome Alterado'})).status,409);
  assert.equal((await call('sender',`/documents/${id}`)).data.history.length,3);
  const pending = await call('sender','/documents','POST',docForm());
  assert.equal((await call('receiver',`/documents/${pending.data.id}/reject`,'PATCH',{reason:'Dados incorretos'})).data.status,'rejected');
  assert.equal((await call('receiver',`/documents/${pending.data.id}/sign`,'PATCH',{signature:'typed:Nome do Destinatário'})).status,409);
  const before = fs.readdirSync(process.env.UPLOAD_DIR).length;
  assert.equal((await call('sender','/documents','POST',docForm('missing'))).status,400);
  assert.equal((await call('sender','/documents','POST',docForm('receiver','<script>alert(1)</script>','application/pdf','arquivo.pdf'))).status,400);
  assert.equal((await call('sender','/documents','POST',docForm('receiver','text','text/html','arquivo.html'))).status,400);
  assert.equal(fs.readdirSync(process.env.UPLOAD_DIR).length,before);
});

test('chat assign concurrency, private messages, edit/delete rights and unread count', async () => {
  const assignments = await Promise.all([call('sender','/extensions/assign','POST',{}),call('sender','/extensions/assign','POST',{})]);
  assert.equal(assignments[0].data.id,assignments[1].data.id);
  await call('receiver','/extensions/assign','POST',{});
  assert.equal((await call('sender','/extensions/messages','POST',{to_user_id:'receiver',content:{x:'bad'}})).status,400);
  const sent = await call('sender','/extensions/messages','POST',{to_user_id:'receiver',content:'Mensagem privada'});
  assert.equal(sent.status,201); const id = sent.data.id;
  assert.equal((await call('receiver','/extensions/messages/unread')).data.count,1);
  assert.equal((await call('outsider','/extensions/messages/sender')).data.length,0);
  assert.equal((await call('receiver',`/extensions/messages/${id}`,'PUT',{content:'Alteração indevida'})).status,404);
  assert.equal((await call('sender',`/extensions/messages/${id}`,'PUT',{content:'Mensagem editada'})).data.content,'Mensagem editada');
  assert.equal((await call('receiver','/extensions/messages/sender')).data[0].is_read,1);
  assert.equal((await call('receiver','/extensions/messages/unread')).data.count,0);
  assert.equal((await call('outsider',`/extensions/messages/${id}`,'DELETE')).status,404);
  assert.equal((await call('sender',`/extensions/messages/${id}`,'DELETE')).status,200);
  assert.equal((await call('receiver','/extensions/messages/sender')).data.length,0);
});

test('mensagens de voz: upload, acesso privado, edição bloqueada e remoção do arquivo', async () => {
  const content = Buffer.from('1a45dfa3000000000000000000000000', 'hex');
  const form = new FormData();
  form.set('to_user_id', 'receiver');
  form.set('audio', new Blob([content], { type: 'audio/webm' }), 'mensagem.webm');
  const created = await call('sender', '/extensions/messages/audio', 'POST', form);
  assert.equal(created.status, 201);
  assert.equal(created.data.message_type, 'audio');
  assert.ok(!('audio_file_path' in created.data));
  const id = created.data.id;
  const list = (await call('receiver', '/extensions/messages/sender')).data;
  assert.ok(list.some(message => message.id === id && message.message_type === 'audio'));
  assert.ok(!('audio_file_path' in list.find(message => message.id === id)));
  assert.equal((await call('outsider', `/extensions/messages/${id}/audio`)).status, 404);
  const audio = await fetch(base + `/api/extensions/messages/${id}/audio`, {headers:{Cookie:cookies.receiver}});
  assert.equal(audio.status, 200);
  assert.equal(Buffer.compare(Buffer.from(await audio.arrayBuffer()),content),0);
  assert.equal((await call('sender', `/extensions/messages/${id}`, 'PUT', {content:'Editar áudio'})).status, 400);
  assert.equal((await call('sender', `/extensions/messages/${id}`, 'DELETE')).status, 200);
  assert.equal((await call('receiver', `/extensions/messages/${id}/audio`)).status, 404);
});

test('notification ownership, read state, persisted preferences and disabled notifications', async () => {
  const listing = (await call('receiver','/notifications')).data;
  assert.ok(listing.unread_count>0);
  assert.equal((await call('outsider',`/notifications/${listing.notifications[0].id}/read`,'PATCH',{})).status,404);
  assert.equal((await call('receiver','/notifications/read-all','PATCH',{})).status,200);
  assert.equal((await call('receiver','/notifications')).data.unread_count,0);
  const prefs = {theme:'light',effects:'off',focus:true,notifications:false,highContrast:true,largeText:true};
  assert.equal((await call('receiver','/preferences','PATCH',prefs)).status,200);
  assert.deepEqual((await call('receiver','/preferences')).data,prefs);
  assert.equal((await call('receiver','/preferences','PATCH',{theme:'bogus'})).status,400);
  await call('sender','/extensions/messages','POST',{to_user_id:'receiver',content:'Sem notificação'});
  assert.equal((await call('receiver','/notifications')).data.unread_count,0);
});

test('AI integration sends real configured HTTP request, validates response and does not create requests automatically', async () => {
  let calls = 0;
  const suggestion = {title:'Revisar acesso',summary:'Solicitação de acesso ao relatório.',category:'access',priority:'medium',recipient_id:'receiver',checklist:['Conferir permissões'],suggested_due_date:null,questions:['Qual relatório?']};
  const provider = http.createServer(async (req,res) => {
    calls++;
    let data=''; for await (const chunk of req) data+=chunk;
    res.setHeader('Content-Type','application/json');
    if (req.url === '/v1/chat/completions') {
      const payload=JSON.parse(data); assert.equal(payload.model,'test-model'); assert.equal(payload.messages[1].content,'Preciso de acesso ao relatório.');
      res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(suggestion)}}]}));
    } else { assert.ok(data.includes('name="file"')); res.end(JSON.stringify({text:'Texto de teste devolvido pelo provedor HTTP de teste.'})); }
  });
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
  process.env.AI_PROVIDER='compatible'; process.env.AI_MODEL='test-model'; process.env.AI_BASE_URL=`http://127.0.0.1:${provider.address().port}/v1`;
  process.env.TRANSCRIPTION_PROVIDER='compatible';process.env.TRANSCRIPTION_MODEL='test-transcription';process.env.TRANSCRIPTION_BASE_URL=process.env.AI_BASE_URL;
  try {
    const before=(await call('leader','/requests')).data.length;
    const result=await call('sender','/ai/suggest','POST',{text:'Preciso de acesso ao relatório.',consent:true});
    assert.equal(result.status,200); assert.deepEqual(result.data.suggestion,suggestion);
    assert.equal((await call('leader','/requests')).data.length,before);
    const form=new FormData();form.set('consent','true');form.set('audio',new Blob([Buffer.from('1a45dfa30000000000000000','hex')],{type:'audio/webm'}),'audio.webm');
    assert.equal((await call('sender','/ai/transcribe','POST',form)).data.text,'Texto de teste devolvido pelo provedor HTTP de teste.');
    assert.equal(calls,2);
    assert.throws(()=>validateSuggestion({...suggestion,recipient_id:'invented'},[{id:'receiver'}]),{status:502});
    assert.throws(()=>validateSuggestion({...suggestion,checklist:'not-array'},[{id:'receiver'}]),{status:502});
  } finally { await new Promise(resolve=>provider.close(resolve));process.env.AI_PROVIDER='none';process.env.TRANSCRIPTION_PROVIDER='none'; }
});
