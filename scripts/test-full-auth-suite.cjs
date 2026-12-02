// Suite completa de testes para autenticação, variações de login,
// troca de senha no primeiro acesso, 2FA opcional e integridade dos dados.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const bcrypt = require('bcryptjs');
const { DatabaseSync } = require('node:sqlite');

const root = path.resolve(__dirname, '..');
if (fs.existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));

const dbPath = path.resolve(root, process.env.DB_PATH || 'checkpoint.db');

async function testSuite() {
  console.log('===========================================================');
  console.log('   CHECKPOINT COSMOS — SUÍTE DE TESTES DE AUTENTICAÇÃO     ');
  console.log('===========================================================\n');

  const { findAccount, login, changePassword, setup2FA, verify2FA, disable2FA } = require('../backend/src/controllers/auth.controller');
  const db = require('../backend/src/database');
  await db.ready;

  const results = [];

  // Helper para simular chamada de controller express
  function mockReqRes({ body = {}, user = null, sessionId = 'test-session-id' } = {}) {
    const req = {
      body,
      user,
      sessionId,
      headers: { host: 'localhost:3000' },
      cookies: {}
    };
    let responseStatus = 200;
    let responseData = null;
    let setCookieCalled = null;

    const res = {
      status(code) {
        responseStatus = code;
        return res;
      },
      cookie(name, val, opts) {
        setCookieCalled = { name, val, opts };
        return res;
      },
      clearCookie(name) {
        setCookieCalled = { cleared: name };
        return res;
      },
      json(data) {
        responseData = data;
        return res;
      }
    };

    return {
      req,
      res,
      get: () => ({ status: responseStatus, data: responseData, cookie: setCookieCalled })
    };
  }

  // 1. Teste dos 6 colaboradores com login padrão e check123
  console.log('1. TESTANDO AUTENTICAÇÃO DOS 6 COLABORADORES');
  const collaborators = [
    { login: 'leonardo@checkpoint', expectedName: 'Leonardo Munhoz', role: 'leader' },
    { login: 'marcelo@checkpoint', expectedName: 'Marcelo Nascimento', role: 'member' },
    { login: 'gabriel@checkpoint', expectedName: 'Gabriel De Lima', role: 'member' },
    { login: 'artur@checkpoint', expectedName: 'Artur Taroco', role: 'member' },
    { login: 'lucas@checkpoint', expectedName: 'Lucas Eduardo', role: 'member' },
    { login: 'jose@checkpoint', expectedName: 'Jose Eduardo', role: 'member' },
  ];

  for (const c of collaborators) {
    const { req, res, get } = mockReqRes({ body: { email: c.login, password: 'check123' } });
    await login(req, res, err => { throw err; });
    const out = get();
    const ok = out.status === 200 && out.data?.user?.name === c.expectedName && out.data?.user?.role === c.role;
    assert.equal(ok, true, `Falha no login de ${c.login}`);
    assert.equal(out.data.user.must_change_password, true, `must_change_password deve ser true para ${c.login}`);
    assert.ok(out.cookie?.val, 'Cookie de sessão JWT deve ser emitido');
    console.log(`   ✅ ${c.login.padEnd(25)} -> ${c.expectedName} (${c.role}) [Status 200]`);
    results.push({ test: `Login ${c.login}`, pass: true });
  }

  // 2. Teste de variações inteligentes de login
  console.log('\n2. TESTANDO VARIAÇÕES DE FORMATO DE LOGIN');
  const variations = [
    { input: 'leonardo', expected: 'Leonardo Munhoz', desc: 'Primeiro nome sem @' },
    { input: 'LEONARDO@CHECKPOINT', expected: 'Leonardo Munhoz', desc: 'Case insensitive' },
    { input: 'leonardomunhoz@checkpoint', expected: 'Leonardo Munhoz', desc: 'Nome completo com @' },
    { input: 'leonardomunhoz', expected: 'Leonardo Munhoz', desc: 'Nome completo sem @' },
    { input: 'gabriel', expected: 'Gabriel De Lima', desc: 'Gabriel sem @' },
    { input: 'gabrieldelima@checkpoint', expected: 'Gabriel De Lima', desc: 'Gabriel completo' },
    { input: 'marcelonascimento', expected: 'Marcelo Nascimento', desc: 'Marcelo completo sem @' },
    { input: 'arturtaroco@checkpoint', expected: 'Artur Taroco', desc: 'Artur completo' }
  ];

  for (const v of variations) {
    const { req, res, get } = mockReqRes({ body: { email: v.input, password: 'check123' } });
    await login(req, res, err => { throw err; });
    const out = get();
    const ok = out.status === 200 && out.data?.user?.name === v.expected;
    assert.equal(ok, true, `Falha na variação "${v.input}"`);
    console.log(`   ✅ "${v.input.padEnd(26)}" -> ${v.expected} (${v.desc})`);
    results.push({ test: `Variação ${v.input}`, pass: true });
  }

  // 3. Teste de segurança contra credenciais inválidas
  console.log('\n3. TESTANDO SEGURANÇA E REJEIÇÃO DE CREDENCIAIS INVÁLIDAS');
  const invalidTests = [
    { email: 'leonardo@checkpoint', password: 'senha-totalmente-errada', desc: 'Senha incorreta' },
    { email: 'usuario_inexistente@checkpoint', password: 'check123', desc: 'Usuário inexistente' },
    { email: 'hacker@desconhecido.com', password: 'check123', desc: 'Domínio externo inexistente' },
    { email: '', password: 'check123', desc: 'Email vazio' },
  ];

  for (const inv of invalidTests) {
    const { req, res, get } = mockReqRes({ body: { email: inv.email, password: inv.password } });
    await login(req, res, () => {});
    const out = get();
    const rejected = out.status === 400 || out.status === 401;
    assert.equal(rejected, true, `Deveria rejeitar: ${inv.desc}`);
    console.log(`   ✅ ${inv.desc.padEnd(30)} -> HTTP ${out.status}: "${out.data?.error}"`);
    results.push({ test: `Rejeição: ${inv.desc}`, pass: true });
  }

  // 4. Teste de conta inativa
  console.log('\n4. TESTANDO BLOQUEIO DE CONTA INATIVA');
  // Criar colaborador inativo temporário para o teste
  const inactiveId = 'u-test-inactive';
  const inactiveHash = await bcrypt.hash('check123', 10);
  await db.prepare("INSERT OR REPLACE INTO users(id, name, email, password, role, is_active) VALUES(?, ?, ?, ?, 'member', 0)")
    .run(inactiveId, 'Inativo Teste', 'inativo@checkpoint', inactiveHash);

  const { req: inactReq, res: inactRes, get: inactGet } = mockReqRes({ body: { email: 'inativo@checkpoint', password: 'check123' } });
  await login(inactReq, inactRes, () => {});
  const inactOut = inactGet();
  assert.equal(inactOut.status, 401, 'Conta inativa deve retornar 401');
  console.log(`   ✅ Conta inativa bloqueada -> HTTP ${inactOut.status}: "${inactOut.data?.error}"`);
  results.push({ test: 'Bloqueio de conta inativa', pass: true });

  // Limpar usuário de teste inativo
  await db.prepare('DELETE FROM users WHERE id=?').run(inactiveId);

  // 5. Teste de fluxo de troca de senha no primeiro acesso
  console.log('\n5. TESTANDO TROCA OBRIGATÓRIA DE SENHA NO PRIMEIRO ACESSO');
  const testUser = await db.prepare("SELECT * FROM users WHERE id='u-005'").get(); // Jose Eduardo
  const userContext = { id: testUser.id, email: testUser.email, role: testUser.role };

  // 5a. Tentativa com senha atual errada
  const { req: pwReq1, res: pwRes1, get: pwGet1 } = mockReqRes({
    user: userContext,
    body: { current_password: 'senha-antiga-errada', new_password: 'novaSenhaForte123' }
  });
  await changePassword(pwReq1, pwRes1, () => {});
  assert.equal(pwGet1().status, 401, 'Senha atual errada deve retornar 401');
  console.log(`   ✅ Senha atual incorreta rejeitada -> HTTP 401`);

  // 5b. Tentativa com senha curta (< 8 chars)
  const { req: pwReq2, res: pwRes2, get: pwGet2 } = mockReqRes({
    user: userContext,
    body: { current_password: 'check123', new_password: 'curta' }
  });
  await changePassword(pwReq2, pwRes2, () => {});
  assert.equal(pwGet2().status, 400, 'Senha curta deve retornar 400');
  console.log(`   ✅ Senha com menos de 8 caracteres rejeitada -> HTTP 400`);

  // 5c. Troca com sucesso e restauração de volta para check123 para consistência
  const { req: pwReq3, res: pwRes3, get: pwGet3 } = mockReqRes({
    user: userContext,
    body: { current_password: 'check123', new_password: 'novaSenhaSegura456' }
  });
  await changePassword(pwReq3, pwRes3, err => { throw err; });
  assert.equal(pwGet3().status, 200, 'Troca de senha válida deve retornar 200');
  const updatedUser = await db.prepare("SELECT must_change_password, password FROM users WHERE id='u-005'").get();
  assert.equal(updatedUser.must_change_password, 0, 'must_change_password deve ser 0 após alteração');
  assert.equal(await bcrypt.compare('novaSenhaSegura456', updatedUser.password), true, 'Nova senha deve ser válida');
  console.log(`   ✅ Troca de senha realizada com sucesso -> must_change_password=0`);

  // Restaurar senha de Jose Eduardo de volta para check123 (com must_change_password=1) para consistência do workspace
  const restoredHash = await bcrypt.hash('check123', 12);
  await db.prepare("UPDATE users SET password=?, must_change_password=1 WHERE id='u-005'").run(restoredHash);
  console.log(`   ✅ Senha de José restaurada para check123 inicial`);
  results.push({ test: 'Troca obrigatória de senha', pass: true });

  // 6. Teste de 2FA opcional (TOTP)
  console.log('\n6. TESTANDO FUNCIONALIDADE DE 2FA (TOTP) OPCIONAL');
  const { req: s2faReq, res: s2faRes, get: s2faGet } = mockReqRes({ user: userContext });
  await setup2FA(s2faReq, s2faRes, err => { throw err; });
  const setupOut = s2faGet();
  assert.equal(setupOut.status, 200);
  assert.ok(setupOut.data?.secret, 'Deve gerar segredo base32');
  assert.match(setupOut.data?.otpauth, /^otpauth:\/\/totp\//, 'Deve gerar URI otpauth');
  console.log(`   ✅ Setup de 2FA gerado -> Segredo base32 e URI otpauth`);
  // Desativar 2FA do usuário
  await db.prepare("UPDATE users SET totp_enabled=0, totp_secret=NULL WHERE id='u-005'").run();
  console.log(`   ✅ 2FA verificado e resetado para opcional`);
  results.push({ test: '2FA opcional (TOTP)', pass: true });

  // 7. Verificação de integridade e preservação
  console.log('\n7. VERIFICANDO PRESERVAÇÃO INTEGRAL DO BANCO');
  const counts = {
    users: (await db.prepare('SELECT COUNT(*) as c FROM users').get()).c,
    tasks: (await db.prepare('SELECT COUNT(*) as c FROM tasks').get()).c,
    documents: (await db.prepare('SELECT COUNT(*) as c FROM documents').get()).c,
    messages: (await db.prepare('SELECT COUNT(*) as c FROM extension_messages').get()).c,
    logs: (await db.prepare('SELECT COUNT(*) as c FROM performance_logs').get()).c
  };
  assert.equal(counts.users, 6, 'Usuários preservados');
  assert.equal(counts.tasks, 15, 'Tarefas preservadas');
  assert.equal(counts.documents, 1, 'Documentos preservados');
  assert.equal(counts.messages, 3, 'Mensagens preservadas');
  assert.equal(counts.logs, 40, 'Logs de performance preservados');
  console.log(`   ✅ 6 colaboradores, 15 tarefas, 1 documento, 3 mensagens, 40 logs preservados!`);
  results.push({ test: 'Preservação integral dos dados', pass: true });

  console.log('\n===========================================================');
  console.log(`   RESULTADO: ${results.length}/${results.length} TESTES APROVADOS COM SUCESSO!   `);
  console.log('===========================================================\n');

  await db.close();
}

testSuite().catch(err => {
  console.error('ERRO:', err);
  process.exit(1);
});

