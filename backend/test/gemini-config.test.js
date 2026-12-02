'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const bcrypt = require('bcryptjs');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'checkpoint-gemini-test-'));
process.env.DB_PATH = path.join(temp, 'test.sqlite');
process.env.BACKUP_DIR = path.join(temp, 'backups');
process.env.UPLOAD_DIR = path.join(temp, 'uploads');
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.CHECKPOINT_MASTER_KEY = randomBytes(32).toString('base64');
process.env.NODE_ENV = 'test';
delete process.env.APP_ORIGIN;

const db = require('../src/database');
const { startServer } = require('../src/app');
const { generateTotp } = require('../src/services/two-factor');
const { decryptSecret } = require('../src/services/secret-box');
const { GEMINI_PURPOSE } = require('../src/services/ai');

const password = 'test-gemini-admin-123';
const adminTotpSecret = 'JBSWY3DPEHPK3PXP';

test('Fase 3: Configuração administrativa do Gemini, chave cifrada, privacidade, teste e status', async () => {
  const runtime = await startServer({ port: 0, host: '127.0.0.1' });
  const base = `http://127.0.0.1:${runtime.server.address().port}`;
  const sessions = {};

  async function call(route, { user, method = 'GET', body } = {}) {
    const response = await fetch(base + '/api' + route, {
      method,
      headers: {
        ...(user && sessions[user] ? { Cookie: sessions[user] } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    return { status: response.status, data, response };
  }

  async function login(user, loginPassword = password, totpSecret = adminTotpSecret) {
    const result = await call('/auth/login', {
      method: 'POST',
      body: {
        email: `${user}@test.local`,
        password: loginPassword,
        ...(totpSecret ? { totp_code: generateTotp(totpSecret) } : {}),
      },
    });
    const cookie = result.response.headers.get('set-cookie');
    if (cookie) sessions[user] = cookie.split(';')[0];
    return result;
  }

  try {
    // 1. Migração v5 ativa
    const version = (await db.prepare('PRAGMA user_version').get()).user_version;
    assert.equal(version, 6, 'Migração deve incluir mensagens de voz (v6)');

    const hash = await bcrypt.hash(password, 4);
    await db.prepare(`INSERT INTO users(id,name,email,password,role,is_active,totp_enabled,totp_secret)
      VALUES('ceo','CEO Master','ceo@test.local',?,'admin_master',1,1,?)`).run(hash, adminTotpSecret);
    await db.prepare(`INSERT INTO users(id,name,email,password,role,is_active,totp_enabled)
      VALUES('colab','Colaborador','colab@test.local',?,'member',1,0)`).run(hash);

    // 2. Colaborador comum não pode acessar configuração de IA
    await login('colab', password, null);
    const deniedConfig = await call('/admin/ai', { user: 'colab' });
    assert.equal(deniedConfig.status, 403);

    // 3. Admin Master acessa GET /api/admin/ai
    await login('ceo', password, adminTotpSecret);
    const initialConfig = await call('/admin/ai', { user: 'ceo' });
    assert.equal(initialConfig.status, 200);
    assert.equal(initialConfig.data.ai_provider, 'gemini');
    assert.equal(initialConfig.data.ai_model, 'gemini-2.5-flash');
    assert.equal(initialConfig.data.has_api_key, false);
    assert.equal(initialConfig.data.key_preview, null);

    // 4. Tentativa de habilitar IA sem aprovação de privacidade é rejeitada com 409
    const rejectPrivacy = await call('/admin/ai', {
      user: 'ceo',
      method: 'PATCH',
      body: { ai_enabled: true, ai_privacy_approved: false },
    });
    assert.equal(rejectPrivacy.status, 409);

    // 5. Tentativa de habilitar IA com Gemini sem chave cadastrada é rejeitada com 400
    const rejectNoKey = await call('/admin/ai', {
      user: 'ceo',
      method: 'PATCH',
      body: { ai_enabled: true, ai_privacy_approved: true },
    });
    assert.equal(rejectNoKey.status, 400);

    // 6. Salvamento da chave da API Gemini do AI Studio (formato AIza...)
    const mockApiKey = 'AIzaSyA1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q';
    const savedConfig = await call('/admin/ai', {
      user: 'ceo',
      method: 'PATCH',
      body: {
        ai_enabled: true,
        ai_privacy_approved: true,
        ai_transcription_enabled: true,
        ai_provider: 'gemini',
        ai_model: 'gemini-2.5-flash',
        api_key: mockApiKey,
      },
    });
    assert.equal(savedConfig.status, 200);
    assert.equal(savedConfig.data.ai_enabled, true);
    assert.equal(savedConfig.data.has_api_key, true);

    // 7. Validação de criptografia e sigilo no banco
    const policyDb = await db.prepare('SELECT * FROM organization_policies WHERE id=1').get();
    assert.equal(policyDb.ai_enabled, 1);
    assert.equal(policyDb.ai_privacy_approved, 1);
    assert.notEqual(policyDb.ai_api_key_encrypted, mockApiKey, 'Chave NÃO pode estar em texto puro no banco');
    assert.ok(policyDb.ai_api_key_encrypted.startsWith('v1.'), 'Chave deve estar em envelope cifrado v1');
    const decrypted = decryptSecret(policyDb.ai_api_key_encrypted, GEMINI_PURPOSE);
    assert.equal(decrypted, mockApiKey, 'Chave descriptografada deve coincidir com a original');

    // 8. Chave mascarada no GET /api/admin/ai
    const checkConfig = await call('/admin/ai', { user: 'ceo' });
    assert.equal(checkConfig.status, 200);
    assert.equal(checkConfig.data.has_api_key, true);
    assert.ok(checkConfig.data.key_preview.endsWith('5P6Q'), 'Deve mostrar apenas últimos 4 caracteres mascarados');
    assert.ok(!JSON.stringify(checkConfig.data).includes(mockApiKey), 'Chave completa nunca pode ser enviada ao cliente');

    // 9. Auditoria gerada sem vazar segredos
    const auditEvents = await db.prepare("SELECT * FROM admin_audit_events WHERE action='admin.ai.config.update'").all();
    assert.equal(auditEvents.length, 3, 'Deve registrar tentativas negadas e a atualização bem-sucedida');
    const successEvent = auditEvents.find(e => e.outcome === 'success');
    assert.ok(successEvent, 'Deve ter registrado evento de sucesso');
    assert.ok(!successEvent.details_json.includes(mockApiKey), 'Auditoria não pode conter o valor da chave');
    assert.ok(successEvent.details_json.includes('"key_updated":true'));

    // 10. Status da IA geral (/api/ai/status) reflete disponibilidade
    const aiStatus = await call('/ai/status', { user: 'colab' });
    assert.equal(aiStatus.status, 200);
    assert.equal(aiStatus.data.assistant.available, true);
    assert.equal(aiStatus.data.assistant.provider, 'gemini');
    assert.equal(aiStatus.data.transcription.available, true);
    assert.ok(aiStatus.data.assistant.disclosure.includes('Google Gemini'));

  } finally {
    await runtime.close();
    const resolved = path.resolve(temp);
    if (!resolved.startsWith(path.resolve(os.tmpdir()) + path.sep + 'checkpoint-gemini-test-')) {
      throw new Error('Unsafe test cleanup target');
    }
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
