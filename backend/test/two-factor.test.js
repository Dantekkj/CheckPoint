'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const bcrypt = require('bcryptjs');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'checkpoint-2fa-test-'));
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
const { TOTP_PURPOSE } = require('../src/services/two-factor');

const password = 'test-2fa-password-123';

test('2FA completo: setup, QR code, verificação, login TOTP/recovery, replay, regeneração e desativação', async () => {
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

  async function login(user, loginPassword = password, totpCode, recoveryCode) {
    const result = await call('/auth/login', {
      method: 'POST',
      body: {
        email: `${user}@test.local`,
        password: loginPassword,
        ...(totpCode ? { totp_code: totpCode } : {}),
        ...(recoveryCode ? { recovery_code: recoveryCode } : {}),
      },
    });
    const cookie = result.response.headers.get('set-cookie');
    if (cookie) sessions[user] = cookie.split(';')[0];
    return result;
  }

  try {
    const hash = await bcrypt.hash(password, 4);
    await db.prepare(`INSERT INTO users(id,name,email,password,role,is_active,totp_enabled)
      VALUES('alice','Alice','alice@test.local',?,'member',1,0)`).run(hash);

    // 1. Login sem 2FA funciona normalmente
    const initialLogin = await login('alice');
    assert.equal(initialLogin.status, 200);
    assert.equal(initialLogin.data.user.totp_enabled, false);

    // 2. Status inicial do 2FA
    const statusBefore = await call('/auth/2fa/status', { user: 'alice' });
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.data.enabled, false);
    assert.equal(statusBefore.data.recovery_codes_remaining, 0);

    // 3. Iniciar Setup de 2FA
    const setupRes = await call('/auth/2fa/setup', { user: 'alice', method: 'POST', body: {} });
    assert.equal(setupRes.status, 200);
    assert.ok(setupRes.data.challenge_id, 'Deve retornar challenge_id');
    assert.ok(setupRes.data.qr_data_url?.startsWith('data:image/png;base64,'), 'Deve gerar data URL do QR Code');
    assert.ok(setupRes.data.manual_key, 'Deve retornar chave manual');
    const challengeId = setupRes.data.challenge_id;
    const manualKey = setupRes.data.manual_key;

    // 4. Verificação com código errado
    const wrongVerify = await call('/auth/2fa/verify', {
      user: 'alice',
      method: 'POST',
      body: { challenge_id: challengeId, code: '000000' },
    });
    assert.equal(wrongVerify.status, 400);

    // 5. Verificação com código correto ativa 2FA e retorna recovery codes
    const validCode = generateTotp(manualKey);
    const goodVerify = await call('/auth/2fa/verify', {
      user: 'alice',
      method: 'POST',
      body: { challenge_id: challengeId, code: validCode },
    });
    assert.equal(goodVerify.status, 200);
    assert.equal(goodVerify.data.totp_enabled, true);
    assert.equal(goodVerify.data.recovery_codes?.length, 10, 'Deve gerar 10 códigos de recuperação');
    const recoveryCodes = goodVerify.data.recovery_codes;

    // 6. Conferir status no banco: segredo cifrado e totp_enabled=1
    const aliceDb = await db.prepare('SELECT totp_enabled,totp_secret,totp_secret_encrypted FROM users WHERE id=?').get('alice');
    assert.equal(aliceDb.totp_enabled, 1);
    assert.equal(aliceDb.totp_secret, null, 'Segredo em texto puro não deve ser persistido');
    assert.ok(aliceDb.totp_secret_encrypted, 'Segredo deve estar cifrado');
    assert.equal(decryptSecret(aliceDb.totp_secret_encrypted, TOTP_PURPOSE), manualKey);

    // 7. Novo login de Alice agora exige 2FA
    delete sessions.alice;
    const loginNeeds2FA = await login('alice');
    assert.equal(loginNeeds2FA.status, 200);
    assert.equal(loginNeeds2FA.data.require_2fa, true);
    assert.equal(loginNeeds2FA.data.allow_recovery, true);

    // 8. Replay do mesmo código usado no verify deve falhar por proteção contra replay
    const replayLogin = await login('alice', password, validCode);
    assert.equal(replayLogin.status, 401);

    // 9. Login com código de recuperação de uso único
    const usedCode = recoveryCodes[0];
    const recoveryLogin = await login('alice', password, undefined, usedCode);
    assert.equal(recoveryLogin.status, 200);
    assert.ok(sessions.alice, 'Deve estabelecer sessão válida com código de recuperação');

    // 10. Reutilização do mesmo código de recuperação deve falhar
    delete sessions.alice;
    const reuseRecoveryLogin = await login('alice', password, undefined, usedCode);
    assert.equal(reuseRecoveryLogin.status, 401);

    // 11. Login com o segundo código de recuperação
    const secondRecoveryLogin = await login('alice', password, undefined, recoveryCodes[1]);
    assert.equal(secondRecoveryLogin.status, 200);

    // 12. Status após consumo de 2 códigos
    const statusMid = await call('/auth/2fa/status', { user: 'alice' });
    assert.equal(statusMid.data.recovery_codes_remaining, 8);

    // 13. Regeneração de códigos de recuperação (step-up já ativo da sessão recente)
    const regenRes = await call('/auth/2fa/recovery/regenerate', { user: 'alice', method: 'POST', body: {} });
    assert.equal(regenRes.status, 200);
    assert.equal(regenRes.data.recovery_codes?.length, 10);
    const newRecoveryCodes = regenRes.data.recovery_codes;
    assert.notEqual(newRecoveryCodes[0], recoveryCodes[2], 'Novos códigos devem ser diferentes');

    // Códigos antigos devem ter sido invalidados
    delete sessions.alice;
    const oldCodeLogin = await login('alice', password, undefined, recoveryCodes[2]);
    assert.equal(oldCodeLogin.status, 401);

    // Novo código funciona
    const newCodeLogin = await login('alice', password, undefined, newRecoveryCodes[0]);
    assert.equal(newCodeLogin.status, 200);

    // 14. Desativar 2FA com código de recuperação
    const disableRes = await call('/auth/2fa/disable', {
      user: 'alice',
      method: 'POST',
      body: { password, recovery_code: newRecoveryCodes[1] },
    });
    assert.equal(disableRes.status, 200);
    assert.equal(disableRes.data.totp_enabled, false);

    // Status agora desativado
    const statusAfter = await call('/auth/2fa/status', { user: 'alice' });
    assert.equal(statusAfter.data.enabled, false);

    // Login volta a entrar direto sem 2FA
    delete sessions.alice;
    const loginDisabled = await login('alice');
    assert.equal(loginDisabled.status, 200);
    assert.equal(loginDisabled.data.require_2fa, undefined);

  } finally {
    await runtime.close();
    const resolved = path.resolve(temp);
    if (!resolved.startsWith(path.resolve(os.tmpdir()) + path.sep + 'checkpoint-2fa-test-')) {
      throw new Error('Unsafe test cleanup target');
    }
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

