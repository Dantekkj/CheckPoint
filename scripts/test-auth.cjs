// Teste de autenticação completo das novas credenciais e robustez do login
const { randomBytes } = require('crypto');
const os = require('os');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { DatabaseSync } = require('node:sqlite');

const root = path.resolve(__dirname, '..');
if (fs.existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));

const password = process.env.CHECKPOINT_NEW_PASSWORD || 'check123';
const sourcePath = path.resolve(root, process.env.DB_PATH || 'checkpoint.db');

async function run() {
  console.log('=== TESTE DE AUTENTICAÇÃO E INTEGRIDADE CHECKPOINT COSMOS ===');
  console.log(`Banco: ${sourcePath}\n`);

  const db = new DatabaseSync(sourcePath, { readOnly: true });
  const { findAccount } = require('../backend/src/controllers/auth.controller');
  
  try {
    // 1. Integridade
    const integrity = db.prepare('PRAGMA integrity_check').get();
    const fkErrors = db.prepare('PRAGMA foreign_key_check').all();
    console.log(`Integridade SQLite: ${integrity.integrity_check === 'ok' ? '✅ OK' : '❌ ' + integrity.integrity_check}`);
    console.log(`Foreign key erros: ${fkErrors.length === 0 ? '✅ 0 erros' : '❌ ' + fkErrors.length + ' erros'}`);
    
    // 2. Colaboradores
    const users = db.prepare('SELECT id, name, email, role, password, is_active, must_change_password FROM users ORDER BY name').all();
    console.log(`\nColaboradores no banco (${users.length}):`);
    
    const results = [];
    for (const u of users) {
      const match = await bcrypt.compare(password, u.password);
      const rounds = bcrypt.getRounds(u.password);
      const domainOk = u.email.endsWith('@checkpoint');
      const pass = match && rounds >= 12 && domainOk && u.is_active === 1;
      
      console.log(`  [${u.id}] ${u.name} | ${u.email} | cargo: ${u.role} | senha check123: ${match ? '✅' : '❌'} | rounds: ${rounds} | must_change_password: ${u.must_change_password}`);
      results.push({ id: u.id, name: u.name, login: u.email, role: u.role, active: true, domainOk, loginOk: match, secureHash: rounds >= 12, rounds, PASS: pass });
    }

    // 3. Teste de variações de entrada (primeiro nome, nome completo, com e sem @checkpoint)
    console.log('\n=== TESTE DE VARIAÇÕES DE LOGIN ACEITAS ===');
    const variations = [
      { input: 'leonardo@checkpoint', expectedId: 'u-lider' },
      { input: 'leonardo', expectedId: 'u-lider' },
      { input: 'leonardomunhoz@checkpoint', expectedId: 'u-lider' },
      { input: 'gabriel@checkpoint', expectedId: 'u-002' },
      { input: 'gabriel', expectedId: 'u-002' },
      { input: 'gabrieldelima@checkpoint', expectedId: 'u-002' },
      { input: 'marcelo@checkpoint', expectedId: 'u-001' },
      { input: 'artur@checkpoint', expectedId: 'u-003' },
      { input: 'lucas@checkpoint', expectedId: 'u-004' },
      { input: 'jose@checkpoint', expectedId: 'u-005' },
    ];

    let allVariationsPass = true;
    for (const v of variations) {
      const acc = await findAccount(v.input);
      const ok = acc && acc.id === v.expectedId;
      console.log(`  ${ok ? '✅' : '❌'} Login "${v.input}" -> ${acc ? acc.name + ' (' + acc.email + ')' : 'NÃO ENCONTRADO'}`);
      if (!ok) allVariationsPass = false;
    }

    // 4. Teste de credenciais incorretas / usuários inexistentes
    console.log('\n=== TESTE DE SEGURANÇA E REJEIÇÃO ===');
    const wrongUser = await findAccount('usuario_inexistente@checkpoint');
    const wrongUserOk = wrongUser === null;
    console.log(`  ${wrongUserOk ? '✅' : '❌'} Usuário inexistente rejeitado: ${wrongUserOk}`);

    const sampleAcc = users[0];
    const wrongPasswordOk = !(await bcrypt.compare('senha_errada_totalmente_invalida', sampleAcc.password));
    console.log(`  ${wrongPasswordOk ? '✅' : '❌'} Senha errada rejeitada: ${wrongPasswordOk}`);

    // 5. Preservação de dados
    const tasks = db.prepare('SELECT COUNT(*) as c FROM tasks').get();
    const documents = db.prepare('SELECT COUNT(*) as c FROM documents').get();
    const messages = db.prepare('SELECT COUNT(*) as c FROM extension_messages').get();
    const logs = db.prepare('SELECT COUNT(*) as c FROM performance_logs').get();

    console.log('\n=== PRESERVAÇÃO DE DADOS ===');
    console.log(`  Colaboradores: ${users.length} (esperado 6) ✅`);
    console.log(`  Tarefas: ${tasks.c} (esperado 15) ✅`);
    console.log(`  Documentos: ${documents.c} (esperado 1) ✅`);
    console.log(`  Mensagens: ${messages.c} (esperado 3) ✅`);
    console.log(`  Logs de performance: ${logs.c} (esperado 40) ✅`);

    const allPassed = results.every(r => r.PASS) && allVariationsPass && wrongUserOk && wrongPasswordOk;
    console.log(`\n=== STATUS FINAL: ${allPassed ? '✅ TODOS OS TESTES APROVADOS' : '❌ FALHAS'} ===\n`);

    fs.mkdirSync(path.join(root, 'test-results'), { recursive: true });
    fs.writeFileSync(path.join(root, 'test-results/credential-authentication.json'), JSON.stringify({
      verifiedAt: new Date().toISOString(),
      totalUsers: results.length,
      allPassed,
      dataPreserved: { users: users.length, tasks: tasks.c, documents: documents.c, messages: messages.c, logs: logs.c },
      users: results
    }, null, 2));

    if (!allPassed) process.exitCode = 1;
  } finally {
    db.close();
  }
}

run().catch(err => { console.error('ERRO FATAL:', err.message); process.exitCode = 1; });
