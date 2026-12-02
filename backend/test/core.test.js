const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomBytes } = require('crypto');
const { once } = require('events');
const WebSocket = require('ws');
const bcrypt = require('bcryptjs');
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'checkpoint-core-'));
process.env.DB_PATH = path.join(temp,'test.sqlite');
process.env.BACKUP_DIR = path.join(temp,'backups');
process.env.UPLOAD_DIR = path.join(temp,'uploads');
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.NODE_ENV = 'test';
delete process.env.APP_ORIGIN;
const db = require('../src/database');
const { startServer } = require('../src/app');
const { runMigrations } = require('../src/db/migrate');

test('Core COSMOS: autenticação, permissões, check-in, backup e WebSocket', async t => {
  const runtime = await startServer({port:0,host:'127.0.0.1'});
  const base = 'http://127.0.0.1:'+runtime.server.address().port;
  const sessions = {};
  const sockets = [];
  async function call(route, options={}) {
    const { user, method='GET', body, headers={}, raw=false } = options;
    const response = await fetch(base+'/api'+route,{method,headers:{...(user ? {Cookie:sessions[user]} : {}),...(body !== undefined ? {'Content-Type':'application/json'} : {}),...headers},body:body === undefined ? undefined : JSON.stringify(body)});
    const data = await response.json();
    return {status:response.status,data,response};
  }
  async function login(user) {
    const result = await call('/auth/login',{method:'POST',body:{email:user+'@test.local',password:'test-password-123'}});
    assert.equal(result.status,200);
    sessions[user] = result.response.headers.get('set-cookie').split(';')[0];
    return result;
  }
  async function connect(user) {
    const socket = new WebSocket(base.replace('http','ws')+'/ws',{headers:{Cookie:sessions[user],Origin:base}});
    sockets.push(socket);
    const messages=[];
    socket.on('message',raw=>messages.push(JSON.parse(raw.toString())));
    await once(socket,'open');
    return {socket,messages};
  }
  let task;
  try {
    const hash = await bcrypt.hash('test-password-123',10);
    for (const [id,role] of [['leader','leader'],['executor','member'],['validator','member'],['outsider','member']]) {
      await db.prepare('INSERT INTO users(id,name,email,password,role,avatar) VALUES(?,?,?,?,?,?)').run(id,id,id+'@test.local',hash,role,id.slice(0,2));
    }
    await t.test('login real, cookie protegido, sem token em URL, origem verificada',async()=> {
      assert.equal((await call('/auth/me')).status,401);
      assert.equal((await call('/auth/login',{method:'POST',body:{email:'executor@test.local',password:'wrong'}})).status,401);
      const result = await login('leader');
      assert.equal(result.data.token,undefined);
      assert.match(result.response.headers.get('set-cookie'),/HttpOnly/i);
      assert.match(result.response.headers.get('set-cookie'),/SameSite=Strict/i);
      for (const name of ['executor','validator','outsider']) await login(name);
      assert.equal((await call('/auth/me?token='+sessions.leader.split('=')[1])).status,401);
      assert.equal((await call('/auth/login',{method:'POST',headers:{Origin:'https://evil.test'},body:{email:'leader@test.local',password:'test-password-123'}})).status,403);
      assert.equal((await call('/auth/me',{user:'leader'})).data.user.role,'leader');
    });
    await t.test('criação só por líder; leitura e busca não escapam das permissões',async()=> {
      const input={title:'Task confidential orbit',description:'Sensitive details',assignee_id:'executor',validator_id:'validator',priority:'high',due_date:'2027-01-02'};
      assert.equal((await call('/tasks',{user:'executor',method:'POST',body:input})).status,403);
      assert.equal((await call('/tasks',{user:'leader',method:'POST',body:{...input,validator_id:'executor'}})).status,400);
      assert.equal((await call('/tasks',{user:'leader',method:'POST',body:{...input,due_date:'2026-02-30'}})).status,400);
      const result = await call('/tasks',{user:'leader',method:'POST',body:input});
      assert.equal(result.status,201); task=result.data;
      assert.equal((await call('/tasks?mine=false',{user:'outsider'})).data.length,0);
      assert.equal((await call('/tasks/'+task.id,{user:'outsider'})).status,404);
      assert.equal((await call('/tasks/'+task.id+'/comments',{user:'outsider',method:'POST',body:{content:'not allowed'}})).status,404);
      assert.equal((await call('/tasks/stats',{user:'outsider'})).data.total,0);
      const search = await call('/search?q=confidential',{user:'outsider'});
      assert.equal(search.status,200);
      assert.ok(!JSON.stringify(search.data).includes('Task confidential orbit'));
      assert.equal((await call('/tasks/'+task.id,{user:'executor',method:'PATCH',body:{title:'changed'}})).status,403);
      assert.equal((await call('/tasks/'+task.id,{user:'leader',method:'PATCH',body:{validator_id:'executor'}})).status,400);
      assert.equal((await call('/tasks/'+task.id,{user:'leader',method:'PATCH',body:{description:'Updated real description',due_date:null}})).status,200);
      assert.equal((await call('/tasks/'+task.id,{user:'executor'})).data.due_date,null);
    });
    await t.test('check-in concorrente é único e devolução persiste até reenvio',async()=> {
      assert.equal((await call('/tasks/'+task.id+'/executor-checkin',{user:'validator',method:'POST',body:{note:'not executor'}})).status,403);
      const responses = await Promise.all([1,2].map(()=>call('/tasks/'+task.id+'/executor-checkin',{user:'executor',method:'POST',body:{note:'Work ready'}})));
      assert.deepEqual(responses.map(row=>row.status).sort(),[200,409]);
      assert.equal((await call('/tasks/'+task.id,{user:'leader',method:'PATCH',body:{title:'cannot edit now'}})).status,409);
      const returned = await call('/tasks/'+task.id+'/validator-checkin',{user:'validator',method:'POST',body:{decision:'returned',note:'Please adjust edge case'}});
      assert.equal(returned.status,200);
      assert.equal(returned.data.status,'returned');
      assert.equal(returned.data.return_count,1);
      assert.equal((await call('/tasks?status=returned',{user:'executor'})).data.length,1);
      assert.equal((await call('/tasks/stats',{user:'executor'})).data.returned,1);
      const resubmission = await call('/tasks/'+task.id+'/executor-checkin',{user:'executor',method:'POST',body:{note:'Corrected and retested'}});
      assert.equal(resubmission.data.validator_decision,null);
      const approved = await call('/tasks/'+task.id+'/validator-checkin',{user:'validator',method:'POST',body:{decision:'approved',note:'Reviewed and accepted'}});
      assert.equal(approved.data.status,'approved');
      assert.ok(approved.data.completed_at);
      assert.equal(approved.data.return_count,1);
      assert.equal((await call('/tasks/'+task.id+'/validator-checkin',{user:'validator',method:'POST',body:{decision:'approved',note:'repeat'}})).status,409);
      const detail = await call('/tasks/'+task.id,{user:'executor'});
      assert.deepEqual(detail.data.comments.filter(row=>row.type.startsWith('checkin')).map(row=>row.type),['checkin_exec','checkin_val_return','checkin_exec','checkin_val_ok']);
      const weekly = (await call('/performance/weekly',{user:'executor'})).data;
      assert.equal(weekly.reduce((sum,row)=>sum+row.tasks_done,0),1);
      assert.equal(weekly.reduce((sum,row)=>sum+row.tasks_returned,0),1);
      assert.equal((await call('/tasks/activity',{user:'outsider'})).data.length,0);
    });
    await t.test('WebSocket exige sessão e restringe eventos aos participantes',async()=> {
      await new Promise((resolve,reject)=> {
        const socket = new WebSocket(base.replace('http','ws')+'/ws');
        socket.on('unexpected-response',(_req,response)=> { assert.equal(response.statusCode,401); response.resume(); socket.terminate(); resolve(); });
        socket.on('open',()=>reject(new Error('Unauthenticated socket accepted')));
        socket.on('error',()=>{});
      });
      const executor = await connect('executor');
      const outsider = await connect('outsider');
      const created = await call('/tasks',{user:'leader',method:'POST',body:{title:'WebSocket scoped task',assignee_id:'executor',validator_id:'validator'}});
      assert.equal(created.status,201);
      await new Promise(resolve=>setTimeout(resolve,150));
      assert.ok(executor.messages.some(message=>message.type==='task_created' && message.data.id===created.data.id));
      assert.ok(!outsider.messages.some(message=>message.type==='task_created'));
    });
    await t.test('notificações por usuário e revogação da sessão no logout',async()=> {
      const notices = await call('/notifications',{user:'executor'});
      assert.equal(notices.status,200);
      assert.ok(JSON.stringify(notices.data).includes('Tarefa aprovada'));
      assert.ok(!JSON.stringify((await call('/notifications',{user:'outsider'})).data).includes('Tarefa aprovada'));
      const saved = sessions.outsider;
      assert.equal((await call('/auth/logout',{user:'outsider',method:'POST',body:{}})).status,200);
      sessions.outsider=saved;
      assert.equal((await call('/auth/me',{user:'outsider'})).status,401);
    });
    await t.test('transações revertem; migração idempotente gera backup íntegro',async()=> {
      await assert.rejects(db.transaction(async tx=> {
        await tx.prepare("INSERT INTO task_comments(id,task_id,user_id,content,type) VALUES('rollback',?,?,?,'comment')").run(task.id,'executor','Must roll back');
        throw new Error('intentional');
      }),/intentional/);
      assert.equal(await db.prepare("SELECT id FROM task_comments WHERE id='rollback'").get(),undefined);
      const before = await db.prepare('SELECT COUNT(*) c FROM tasks').get();
      await db.exec('PRAGMA user_version=0');
      const result = await runMigrations();
      assert.equal(result.changed,true);
      assert.ok(fs.existsSync(result.backup));
      assert.deepEqual(await db.prepare('SELECT COUNT(*) c FROM tasks').get(),before);
      assert.equal((await runMigrations()).changed,false);
      assert.equal((await db.prepare('PRAGMA integrity_check').get()).integrity_check,'ok');
    });
    await t.test('edição/exclusão mantém documentos; desativação invalida sessões',async()=> {
      const created = await call('/tasks',{user:'leader',method:'POST',body:{title:'Delete referenced task',assignee_id:'executor',validator_id:'validator'}});
      await db.prepare("INSERT INTO documents(id,title,file_name,file_path,file_type,sender_id,recipient_id,related_task_id) VALUES('linked-doc','A','file.txt','file.txt','text/plain','leader','executor',?)").run(created.data.id);
      assert.equal((await call('/tasks/'+created.data.id,{user:'leader',method:'DELETE'})).status,200);
      assert.equal((await db.prepare("SELECT related_task_id FROM documents WHERE id='linked-doc'").get()).related_task_id,null);
      assert.equal((await call('/users/executor/toggle',{user:'leader',method:'PATCH',body:{}})).status,200);
      assert.equal((await call('/auth/me',{user:'executor'})).status,401);
    });
  } finally {
    for (const socket of sockets) socket.terminate();
    await runtime.close();
    const resolved=path.resolve(temp);
    if(!resolved.startsWith(path.resolve(os.tmpdir())+path.sep+'checkpoint-core-'))throw new Error('Unsafe cleanup target');
    fs.rmSync(resolved,{recursive:true,force:true});
  }
});

