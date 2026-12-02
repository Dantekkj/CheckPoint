'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {randomBytes}=require('node:crypto');const bcrypt=require('bcryptjs');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'cosmos-regression-v8-'));
Object.assign(process.env,{DB_PATH:path.join(temp,'test.sqlite'),BACKUP_DIR:path.join(temp,'backups'),UPLOAD_DIR:path.join(temp,'uploads'),JWT_SECRET:randomBytes(48).toString('hex'),CHECKPOINT_MASTER_KEY:randomBytes(32).toString('base64'),NODE_ENV:'test'});
delete process.env.CHECKPOINT_AUTO_OWNER;
const db=require('../src/database');const {startServer}=require('../src/app');
const {encryptSecret}=require('../src/services/secret-box');const {TOTP_PURPOSE,generateTotp}=require('../src/services/two-factor');

test('COSMOS v8: tarefas, solicitações, ramais e métricas após login 2FA de duas etapas',async()=>{
  const app=await startServer({port:0,host:'127.0.0.1'});
  const base=`http://127.0.0.1:${app.server.address().port}/api`;
  const call=async(method,url,body,cookie)=>{
    const response=await fetch(base+url,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body?JSON.stringify(body):undefined});
    return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};
  };
  try {
    const hash=await bcrypt.hash('SenhaRegressao!123456',4);
    for(const [id,role,secret] of [['ceo','admin_master','JBSWY3DPEHPK3PXP'],['colab','employee','GEZDGNBVGY3TQOJQ']]){
      await db.prepare(`INSERT INTO users(id,name,email,password,role,is_active,admission_status,totp_enabled,totp_secret_encrypted,force_2fa_setup)
        VALUES(?,?,?,?,?,1,'active',1,?,0)`).run(id,id,id+'@example.com',hash,role,encryptSecret(secret,TOTP_PURPOSE));
    }
    let login=await call('POST','/auth/login',{email:'ceo@example.com',password:'SenhaRegressao!123456'});
    assert.equal(login.status,200);const master=login.cookie;
    assert.equal(login.data.require_2fa,true);
    assert.equal((await call('GET','/tasks',null,master)).status,403);
    assert.equal((await call('POST','/auth/2fa/login',{totp_code:generateTotp('JBSWY3DPEHPK3PXP')},master)).status,200);
    login=await call('POST','/auth/login',{email:'colab@example.com',password:'SenhaRegressao!123456'});
    assert.equal(login.status,200);const employee=login.cookie;
    assert.equal((await call('POST','/auth/2fa/login',{totp_code:generateTotp('GEZDGNBVGY3TQOJQ')},employee)).status,200);
    assert.equal((await call('POST','/tasks',{title:'Tarefa não autorizada',assignee_id:'colab',validator_id:'ceo'},employee)).status,403);
    const task=await call('POST','/tasks',{title:'Tarefa de revisão',assignee_id:'colab',validator_id:'ceo',description:'Verificar processo'},master);
    assert.equal(task.status,201,JSON.stringify(task.data));
    const employeeTasks=await call('GET','/tasks',null,employee);
    assert.equal(employeeTasks.status,200);assert.ok(employeeTasks.data.some(t=>t.id===task.data.id));
    const req=await call('POST','/requests',{title:'Pedido de acesso',description:'Preciso de acompanhamento nesta tarefa',recipient_id:'ceo',category:'general'},employee);
    assert.equal(req.status,201,JSON.stringify(req.data));
    assert.ok((await call('GET','/requests',undefined,master)).data.some(r=>r.id===req.data.id));
    assert.ok([200,201].includes((await call('POST','/extensions/assign',{},employee)).status));
    assert.ok([200,201].includes((await call('POST','/extensions/assign',{},master)).status));
    const message=await call('POST','/extensions/messages',{to_user_id:'ceo',content:'Mensagem segura da equipe'},employee);
    assert.equal(message.status,201,JSON.stringify(message.data));
    const received=await call('GET','/extensions/messages/colab',undefined,master);
    assert.equal(received.status,200);assert.ok(received.data.some(m=>m.content==='Mensagem segura da equipe'));
    assert.equal((await call('GET','/performance/ranking',undefined,employee)).data.length,1);
    assert.equal((await call('GET','/admin/overview',undefined,employee)).status,403);
  }finally{await app.close();fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:50});}
});
