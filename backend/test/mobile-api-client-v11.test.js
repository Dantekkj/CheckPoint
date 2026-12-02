'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const typescript=require('typescript');
const source=fs.readFileSync(path.resolve(__dirname,'../../frontend/src/lib/api.ts'),'utf8');
const built=typescript.transpileModule(source,{compilerOptions:{module:typescript.ModuleKind.CommonJS,target:typescript.ScriptTarget.ES2022}}).outputText;
function client(fetchImpl){
  const module={exports:{}};
  const events=[];
  const sandbox={module,exports:module.exports,fetch:fetchImpl,window:{setTimeout,clearTimeout,dispatchEvent:e=>events.push(e.type)},
    FormData,TypeError,DOMException,AbortController,Event,URLSearchParams,Date};
  vm.runInNewContext(built,sandbox,{filename:'lib/api.ts'});
  return {api:module.exports.api,events};
}
function response(status,data){return {status,ok:status>=200&&status<300,json:async()=>data};}

test('mobile API client: GET recovers after transient Wi-Fi fetch failure',async()=>{
  let calls=0;
  const {api}=client(async(_path,options)=>{
    assert.equal(options.credentials,'same-origin');
    assert.equal(options.cache,'no-store');
    if(calls++===0)throw new TypeError('Failed to fetch');
    return response(200,{data:'reconnected'});
  });
  assert.equal((await api.get('/health')).data,'reconnected');
  assert.equal(calls,2);
});

test('mobile API client: never retries POST on network error',async()=>{
  let calls=0;
  const {api}=client(async()=>{calls++;throw new TypeError('Failed to fetch');});
  await assert.rejects(api.post('/tasks',{title:'Só uma vez'}),/Sem conexão com o COSMOS/);
  assert.equal(calls,1);
});

test('mobile API client: authenticated requests still revoke on HTTP 401',async()=>{
  const {api,events}=client(async()=>response(401,{error:'Sessão inválida'}));
  await assert.rejects(api.get('/tasks'),/Sessão inválida/);
  assert.deepEqual(events,['session-expired']);
});
