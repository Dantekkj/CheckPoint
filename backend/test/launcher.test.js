const test=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
test('inicializador Node serve build, API e URLs antigas com banco isolado',async()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'checkpoint-launcher-'));
  const root=path.resolve(__dirname,'../..');
  // Fixture estática isolada: testar o servidor não exige build Vite prévio.
  const dist=path.join(temp,'frontend-dist');
  fs.mkdirSync(dist,{recursive:true});
  fs.writeFileSync(path.join(dist,'index.html'),'<!doctype html><html><body><h1>CheckPoint COSMOS</h1></body></html>');
  const child=spawn(process.execPath,[path.join(root,'iniciar.js')],{cwd:root,env:{...process.env,NODE_ENV:'test',PORT:'0',HOST:'127.0.0.1',DB_PATH:path.join(temp,'db.sqlite'),UPLOAD_DIR:path.join(temp,'uploads'),BACKUP_DIR:path.join(temp,'backups'),JWT_SECRET:randomBytes(48).toString('hex'),APP_ORIGIN:'',FRONTEND_DIST:dist},windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='';let exited=false;child.on('exit',()=>{exited=true;});
  try{
    const address=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Inicializador excedeu timeout: '+output)),15000);child.stdout.on('data',chunk=>{output+=chunk;const match=output.match(/CheckPoint COSMOS: (http:\/\/[^\s]+)/);if(match){clearTimeout(timer);resolve(match[1]);}});child.stderr.on('data',chunk=>{output+=chunk;});child.on('error',reject);child.on('exit',code=>{clearTimeout(timer);reject(new Error('Inicializador encerrou: '+code+' '+output));});});
    const index=await fetch(address);assert.equal(index.status,200);assert.match(await index.text(),/CheckPoint/);
    const health=await fetch(address+'/api/health');assert.equal((await health.json()).status,'ok');
    const login=await fetch(address+'/api/auth/me');assert.equal(login.status,401);
    const legacy=await fetch(address+'/tasks.html',{redirect:'manual'});assert.equal(legacy.status,308);assert.equal(legacy.headers.get('location'),'/#/tasks');
    const uploads=await fetch(address+'/uploads/private.pdf');assert.equal(uploads.status,404);
  }finally{
    if(!exited){const end=new Promise(resolve=>child.once('exit',resolve));child.kill('SIGTERM');await end;}
    const resolved=path.resolve(temp);if(!resolved.startsWith(path.resolve(os.tmpdir())+path.sep+'checkpoint-launcher-'))throw new Error('Unsafe cleanup path');
    fs.rmSync(resolved,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
});
