// Authenticate the actual saved credentials against an isolated online copy.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {DatabaseSync,backup}=require('node:sqlite');
const {chromium}=require('@playwright/test');
const {snapshot}=require('./update-checkpoint-logins.cjs');
const root=path.resolve(__dirname,'..');
if(fs.existsSync(path.join(root,'.env')))process.loadEnvFile(path.join(root,'.env'));
const sourcePath=path.resolve(root,process.env.DB_PATH||'checkpoint.db');
const password=process.env.CHECKPOINT_NEW_PASSWORD;
const report={verifiedAt:new Date().toISOString(),users:[],originalUnchangedDuringTests:false};
let temp,source,runtime,browser;
async function run(){
  assert.ok(password,'Defina CHECKPOINT_NEW_PASSWORD para validar as credenciais.');
  fs.mkdirSync(path.join(root,'.runtime'),{recursive:true});
  temp=fs.mkdtempSync(path.join(root,'.runtime','verify-logins-'));
  source=new DatabaseSync(sourcePath,{readOnly:true});
  const original=snapshot(source);
  process.env.DB_PATH=path.join(temp,'copy.sqlite');
  process.env.UPLOAD_DIR=path.join(temp,'uploads');
  process.env.BACKUP_DIR=path.join(temp,'backups');
  process.env.JWT_SECRET=randomBytes(48).toString('hex');
  process.env.NODE_ENV='test';process.env.COOKIE_SECURE='false';
  process.env.AI_PROVIDER=process.env.TRANSCRIPTION_PROVIDER='none';
  delete process.env.APP_ORIGIN;
  await backup(source,process.env.DB_PATH);
  runtime=await require('../backend/src/app').startServer({port:0,host:'127.0.0.1'});
  const url=`http://127.0.0.1:${runtime.server.address().port}`;
  const executablePath=process.env.BROWSER_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':undefined);
  browser=await chromium.launch({headless:true,...executablePath?{executablePath}:{}});
  const users=source.prepare('SELECT id,name,email,role,is_active FROM users ORDER BY name').all();
  for(const user of users){
    const response=await fetch(url+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:user.email,password})});
    assert.equal(response.status,user.is_active?200:401);
    if(user.is_active){
      const data=await response.json();assert.equal(data.user.id,user.id);assert.equal(data.user.role,user.role);
      const cookie=response.headers.get('set-cookie').split(';')[0];
      const me=await fetch(url+'/api/auth/me',{headers:{Cookie:cookie}});assert.equal((await me.json()).user.id,user.id);
      const context=await browser.newContext({reducedMotion:'reduce'});const page=await context.newPage();
      await page.goto(url);await page.getByLabel('Usuário',{exact:true}).fill(user.email);await page.getByLabel('Senha',{exact:true}).fill(password);
      assert.equal(await page.locator('form').evaluate(form=>form.checkValidity()),true);
      await page.getByRole('button',{name:'Acessar workspace'}).click();
      await page.getByRole('button',{name:'Sair da conta'}).waitFor();
      await page.getByRole('heading',{name:new RegExp(user.name.split(' ')[0])}).waitFor();
      await context.close();
    }
    report.users.push({id:user.id,name:user.name,login:user.email,role:user.role,apiStatus:response.status,browser:user.is_active?'login e dashboard aprovados':'conta inativa preservada'});
  }
  const wrong=await fetch(url+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:users[0].email,password:'senha-incorreta-de-teste'})});
  assert.equal(wrong.status,401);
  assert.deepEqual(snapshot(source),original);
  report.originalUnchangedDuringTests=true;report.incorrectPasswordStatus=wrong.status;
  fs.mkdirSync(path.join(root,'test-results'),{recursive:true});
  fs.writeFileSync(path.join(root,'test-results/credential-authentication.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
}
run().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(async()=>{
  await browser?.close();if(runtime)await runtime.close();source?.close();
  if(temp){const resolved=path.resolve(temp);if(!resolved.startsWith(path.join(root,'.runtime')+path.sep)||!path.basename(resolved).startsWith('verify-logins-'))throw new Error('Unsafe cleanup');fs.rmSync(resolved,{recursive:true,force:true,maxRetries:3,retryDelay:100});}
});
