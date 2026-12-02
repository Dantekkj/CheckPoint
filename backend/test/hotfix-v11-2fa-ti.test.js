'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'checkpoint-hotfix-v11-'));
Object.assign(process.env, {
  DB_PATH: path.join(tempDir, 'test.sqlite'),
  BACKUP_DIR: path.join(tempDir, 'backups'),
  UPLOAD_DIR: path.join(tempDir, 'uploads'),
  JWT_SECRET: randomBytes(48).toString('hex'),
  CHECKPOINT_MASTER_KEY: randomBytes(32).toString('base64'),
  NODE_ENV: 'test',
});
const db = require('../src/database');
const { startServer } = require('../src/app');
const { provisionOwner } = require('../src/services/owner-bootstrap');
const { generateTotp } = require('../src/services/two-factor');

function cookies() { return {}; }
function saveCookies(jar, response) {
  for (const header of response.headers.getSetCookie?.() || []) {
    const pair = header.split(';')[0];
    const equal = pair.indexOf('=');
    if (equal === -1) continue;
    const k = pair.slice(0,equal), v=pair.slice(equal+1);
    if (v) jar[k] = v; else delete jar[k];
  }
}
async function call(base, method, route, data, jar) {
  const headers = {};
  if (jar && Object.keys(jar).length) headers.cookie = Object.entries(jar).map(([k,v]) => `${k}=${v}`).join('; ');
  if (data !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(base+route, { method, headers, body: data===undefined ? undefined : JSON.stringify(data) });
  if (jar) saveCookies(jar,response);
  return { status: response.status, data: await response.json(), headers: response.headers };
}
async function loginAndEnroll(base,email,password,inspectRepeatedSetup=false) {
  const jar = cookies();
  let response = await call(base,'POST','/auth/login',{email,password},jar);
  assert.equal(response.status,200,JSON.stringify(response.data));
  const first = await call(base,'POST','/auth/2fa/setup',{},jar);
  assert.equal(first.status,200,JSON.stringify(first.data));
  if (inspectRepeatedSetup) {
    const afterSwitchingApps = await call(base,'POST','/auth/2fa/setup',{},jar);
    assert.equal(afterSwitchingApps.status,200,JSON.stringify(afterSwitchingApps.data));
    assert.equal(afterSwitchingApps.data.challenge_id,first.data.challenge_id,'QR challenge stable when browser reloads');
    assert.equal(afterSwitchingApps.data.manual_key,first.data.manual_key,'TOTP secret must not rotate during enrollment');
    assert.equal(afterSwitchingApps.data.qr_data_url,first.data.qr_data_url,'QR remains identical');
    assert.equal(afterSwitchingApps.headers.get('cache-control'),'no-store','2FA setup must not be cached');
    const invalid = await call(base,'POST','/auth/2fa/verify',{challenge_id:first.data.challenge_id,code:'not-six'},jar);
    assert.equal(invalid.status,400);
    const again = await call(base,'POST','/auth/2fa/setup',{},jar);
    assert.equal(again.data.challenge_id,first.data.challenge_id,'failed attempt must not silently rotate QR');
  }
  const verified = await call(base,'POST','/auth/2fa/verify',{
    challenge_id:first.data.challenge_id, code:generateTotp(first.data.manual_key),
  },jar);
  assert.equal(verified.status,200,JSON.stringify(verified.data));
  const changed = await call(base,'PATCH','/auth/change-password',{
    current_password:password,new_password:password+'-nova!',
  },jar);
  assert.equal(changed.status,200,JSON.stringify(changed.data));
  return jar;
}

test('v11.5: Admin TI autorizado configura todo o Gemini, sem alterar políticas globais',async()=>{
  const app = await startServer({port:0,host:'127.0.0.1'});
  const base=`http://127.0.0.1:${app.server.address().port}/api`;
  try {
    const output=[];
    await provisionOwner(db,{emit:value=>output.push(value)});
    const temporary = output.find(value=>value.includes('Senha temporária:')).split('Senha temporária: ')[1];
    const master = await loginAndEnroll(base,'admin@checkpoint.com',temporary,true);
    // Primeira troca obrigatória: a mesma aba recebe confiança de 25 minutos.
    assert.ok(master.checkpoint_recent_factor,'A confiança deve existir já após o primeiro cadastro do 2FA + troca de senha');
    assert.equal((await call(base,'POST','/auth/logout',{},master)).status,200);
    const masterReturn=await call(base,'POST','/auth/login',{
      email:'admin@checkpoint.com',password:temporary+'-nova!',
    },master);
    assert.equal(masterReturn.status,200,JSON.stringify(masterReturn.data));
    assert.equal(masterReturn.data.require_2fa,false,'O primeiro retorno não deve exigir outro TOTP');
    assert.equal(masterReturn.data.user.auth_complete,true);
    const created = await call(base,'POST','/users',{
      name:'Administrador de TI',email:'ti@teste.local',role:'admin',admin_area:'ti',generate_password:true,
    },master);
    assert.equal(created.status,201,JSON.stringify(created.data));
    const ti = await loginAndEnroll(base,'ti@teste.local',created.data.temporary_password);
    assert.equal((await call(base,'POST','/auth/logout',{},ti)).status,200);
    const tiReturn=await call(base,'POST','/auth/login',{
      email:'ti@teste.local',password:created.data.temporary_password+'-nova!',
    },ti);
    assert.equal(tiReturn.status,200,JSON.stringify(tiReturn.data));
    assert.equal(tiReturn.data.require_2fa,false,'O Admin TI deve preservar a tolerância de 25 minutos');
    assert.equal(tiReturn.data.user.auth_complete,true);
    assert.equal(tiReturn.data.user.can_configure_ai,1,'O backend não pode omitir a permissão do TI no login com 2FA recente');

    const before = await call(base,'GET','/admin/ai',undefined,ti);
    assert.equal(before.status,200,JSON.stringify(before.data));
    assert.equal(before.data.ai_privacy_approved,false);

    // O TI pode autorizar o processamento pelo provedor Gemini sem precisar
    // que o Master execute uma operação técnica no lugar dele.
    const approved = await call(base,'PATCH','/admin/ai',{ai_privacy_approved:true},ti);
    assert.equal(approved.status,200,JSON.stringify(approved.data));
    assert.equal(approved.data.ai_privacy_approved,true);

    // O endpoint de políticas organizacionais continua EXCLUSIVO do Master.
    const deniedPolicy = await call(base,'PATCH','/admin/policies',{session_duration_hours:4},ti);
    assert.equal(deniedPolicy.status,403,JSON.stringify(deniedPolicy.data));
    const originalPolicy = await db.prepare('SELECT session_duration_hours FROM organization_policies WHERE id=1').get();
    assert.equal(originalPolicy.session_duration_hours,8);

    // Um Admin Comercial sem a capacidade CONFIGURE_AI não pode usar a API.
    const commercialCreated = await call(base,'POST','/users',{
      name:'Administrador Comercial',email:'comercial@teste.local',role:'admin',admin_area:'comercial',generate_password:true,
    },master);
    assert.equal(commercialCreated.status,201,JSON.stringify(commercialCreated.data));
    const commercial = await loginAndEnroll(base,'comercial@teste.local',commercialCreated.data.temporary_password);
    const commercialAttempt = await call(base,'PATCH','/admin/ai',{ai_enabled:true,ai_privacy_approved:true},commercial);
    assert.equal(commercialAttempt.status,403,JSON.stringify(commercialAttempt.data));

    const saved = await call(base,'PATCH','/admin/ai',{
      ai_enabled:true,ai_model:'gemini-2.5-flash',ai_provider:'gemini',
      ai_transcription_enabled:false,api_key:'AIza-TEST-ONLY-NOT-REAL-API-KEY-12345',
    },ti);
    assert.equal(saved.status,200,JSON.stringify(saved.data));
    assert.equal(saved.data.ai_enabled,true);
    assert.equal(saved.data.ai_transcription_enabled,false);
    const current = await call(base,'GET','/admin/ai',undefined,ti);
    assert.equal(current.status,200,JSON.stringify(current.data));
    assert.equal(current.data.ai_enabled,true);
    assert.equal(current.data.ai_transcription_enabled,false);
    assert.equal(current.data.ai_privacy_approved,true);
    assert.equal(current.data.ai_model,'gemini-2.5-flash');
    // O serviço de IA deve reconhecer o Gemini como operacional após a configuração do TI.
    const {resolveAiConfig} = require('../src/services/ai');
    const config = await resolveAiConfig('assistant');
    assert.equal(config.available,true,JSON.stringify(config));
    // A autorização técnica da organização não elimina o consentimento individual.
    const individualConsent = await call(base,'GET','/ai/consent',undefined,ti);
    assert.equal(individualConsent.status,200,JSON.stringify(individualConsent.data));
    assert.equal(individualConsent.data.approved,false);
    const unauthorizedPrompt = await call(base,'POST','/ai/draft',{kind:'task',text:'Anotação de teste'},ti);
    assert.equal(unauthorizedPrompt.status,403,JSON.stringify(unauthorizedPrompt.data));

    // TI may disable again, without touching the privacy decision.
    const stopped = await call(base,'PATCH','/admin/ai',{ai_enabled:false,ai_transcription_enabled:true},ti);
    assert.equal(stopped.status,200,JSON.stringify(stopped.data));
    assert.equal(stopped.data.ai_enabled,false);
    assert.equal(stopped.data.ai_transcription_enabled,true);
    assert.equal((await db.prepare('PRAGMA integrity_check').get()).integrity_check,'ok');
  } finally {
    await app.close();
    fs.rmSync(tempDir,{recursive:true,force:true});
  }
});
