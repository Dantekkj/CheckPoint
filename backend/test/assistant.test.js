'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const bcrypt = require('bcryptjs');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'checkpoint-assistant-test-'));
process.env.DB_PATH = path.join(temp, 'test.sqlite');
process.env.BACKUP_DIR = path.join(temp, 'backups');
process.env.UPLOAD_DIR = path.join(temp, 'uploads');
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.CHECKPOINT_MASTER_KEY = randomBytes(32).toString('base64');
process.env.NODE_ENV = 'test';
delete process.env.APP_ORIGIN;

const db = require('../src/database');
const { startServer } = require('../src/app');
const { executeTool, confirmProposal } = require('../src/services/ai-tools');

const password = 'test-assistant-123';

test('Fase 4 e 5: Assistente CheckPoint, ferramentas com escopo e confirmação de propostas', async () => {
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

  async function login(user) {
    const result = await call('/auth/login', {
      method: 'POST',
      body: { email: `${user}@test.local`, password },
    });
    const cookie = result.response.headers.get('set-cookie');
    if (cookie) sessions[user] = cookie.split(';')[0];
    return result;
  }

  try {
    const hash = await bcrypt.hash(password, 4);
    await db.prepare("INSERT INTO users(id,name,email,password,role,is_active) VALUES('leader1','Líder Operacional','leader1@test.local',?,'leader',1)").run(hash);
    await db.prepare("INSERT INTO users(id,name,email,password,role,is_active) VALUES('member1','Lucas Silva','member1@test.local',?,'member',1)").run(hash);
    await db.prepare("INSERT INTO users(id,name,email,password,role,is_active) VALUES('member2','Mariana Costa','member2@test.local',?,'member',1)").run(hash);
    await db.prepare("INSERT INTO users(id,name,email,password,role,is_active) VALUES('outsider1','Outro Membro','outsider1@test.local',?,'member',1)").run(hash);

    const leader = { id: 'leader1', name: 'Líder Operacional', role: 'leader' };
    const member1 = { id: 'member1', name: 'Lucas Silva', role: 'member' };
    const outsider = { id: 'outsider1', name: 'Outro Membro', role: 'member' };

    // Insere tarefas para teste
    const pastDate = '2026-01-01';
    const futureDate = '2027-12-31';
    await db.prepare(`INSERT INTO tasks(id,assignee_id,validator_id,created_by,title,description,priority,status,due_date,created_at)
      VALUES('t1','member1','member2','leader1','Tarefa Atrasada de Lucas','Revisar relatórios','high','pending',?,datetime('now'))`).run(pastDate);
    await db.prepare(`INSERT INTO tasks(id,assignee_id,validator_id,created_by,title,description,priority,status,due_date,created_at)
      VALUES('t2','member1','member2','leader1','Tarefa Futura de Lucas','Implementar teste','medium','pending',?,datetime('now'))`).run(futureDate);
    await db.prepare(`INSERT INTO tasks(id,assignee_id,validator_id,created_by,title,description,priority,status,due_date,created_at)
      VALUES('t3','outsider1','leader1','leader1','Tarefa Privada do Outsider','Confidencial','critical','pending',?,datetime('now'))`).run(pastDate);

    // 1. list_my_tasks respeita escopo: Lucas não vê a tarefa confidencial de outsider1
    const lucasTasks = await executeTool(member1, 'list_my_tasks', {});
    assert.equal(lucasTasks.count, 2);
    assert.ok(lucasTasks.tasks.some(t => t.id === 't1'));
    assert.ok(lucasTasks.tasks.some(t => t.id === 't2'));
    assert.ok(!lucasTasks.tasks.some(t => t.id === 't3'), 'Não deve vazar tarefas de outros colaboradores');

    // 2. list_my_tasks com filtro de atrasadas (overdue_only)
    const overdueTasks = await executeTool(member1, 'list_my_tasks', { overdue_only: true });
    assert.equal(overdueTasks.count, 1);
    assert.equal(overdueTasks.tasks[0].id, 't1');
    assert.equal(overdueTasks.tasks[0].is_overdue, true);

    // 3. summarize_work
    const summary = await executeTool(member1, 'summarize_work', {});
    assert.equal(summary.pending_tasks_count, 2);
    assert.equal(summary.overdue_tasks_count, 1);

    // 4. prepare_request prepara proposta sem criar no banco
    const reqProposal = await executeTool(member1, 'prepare_request', {
      title: 'Ajustar acesso ao sistema',
      description: 'Preciso de permissão para a pasta de dados.',
      category: 'access',
      priority: 'high',
      recipient_name: 'Líder Operacional',
    });
    assert.equal(reqProposal.requires_confirmation, true);
    assert.ok(reqProposal.proposal_id);
    assert.equal(reqProposal.preview.titulo, 'Ajustar acesso ao sistema');

    // Confere que ainda não existe no banco
    const countBefore = (await db.prepare('SELECT COUNT(*) AS c FROM requests').get()).c;
    assert.equal(countBefore, 0);

    // 5. Tentativa de outro usuário confirmar a proposta é bloqueada (403)
    await assert.rejects(
      confirmProposal(outsider, reqProposal.proposal_id),
      { status: 403 },
    );

    // 6. Confirmação legítima pelo próprio usuário cria o registro real
    const confirmed = await confirmProposal(member1, reqProposal.proposal_id);
    assert.equal(confirmed.success, true);
    assert.ok(confirmed.created_id);

    const reqDb = await db.prepare('SELECT * FROM requests WHERE id=?').get(confirmed.created_id);
    assert.equal(reqDb.title, 'Ajustar acesso ao sistema');
    assert.equal(reqDb.requester_id, 'member1');
    assert.equal(reqDb.recipient_id, 'leader1');

    // 7. Idempotência: tentar confirmar novamente a mesma proposta falha com 410
    await assert.rejects(
      confirmProposal(member1, reqProposal.proposal_id),
      { status: 410 },
    );

    // 8. prepare_task: membro comum é recusado
    const memberTaskPrep = await executeTool(member1, 'prepare_task', {
      title: 'Nova tarefa não autorizada',
      assignee_name: 'Mariana Costa',
      validator_name: 'Lucas Silva',
    });
    assert.ok(memberTaskPrep.error.includes('Permissão negada'));

    // 9. prepare_task: líder tem permissão e prepara proposta
    const leaderTaskPrep = await executeTool(leader, 'prepare_task', {
      title: 'Criar documentação de arquitetura',
      description: 'Documentar os novos módulos do sistema.',
      priority: 'high',
      due_date: '2027-06-30',
      assignee_name: 'Mariana Costa',
      validator_name: 'Lucas Silva',
    });
    assert.equal(leaderTaskPrep.requires_confirmation, true);
    assert.ok(leaderTaskPrep.proposal_id);

    // Confirmação da tarefa
    const taskConfirmed = await confirmProposal(leader, leaderTaskPrep.proposal_id);
    assert.equal(taskConfirmed.success, true);
    const taskDb = await db.prepare('SELECT * FROM tasks WHERE id=?').get(taskConfirmed.created_id);
    assert.equal(taskDb.title, 'Criar documentação de arquitetura');
    assert.equal(taskDb.assignee_id, 'member2');
    assert.equal(taskDb.validator_id, 'member1');

    // 10. Teste do endpoint HTTP /api/ai/assistant/confirm
    await login('member1');
    const anotherReq = await executeTool(member1, 'prepare_request', {
      title: 'Chamado via HTTP',
      description: 'Testando confirmação por API',
      category: 'general',
      priority: 'low',
      recipient_name: 'Líder Operacional',
    });
    const httpConfirm = await call('/ai/assistant/confirm', {
      user: 'member1',
      method: 'POST',
      body: { proposal_id: anotherReq.proposal_id },
    });
    assert.equal(httpConfirm.status, 200);
    assert.equal(httpConfirm.data.success, true);

    // Não escolher destinatário aleatório quando a IA omitir ou errar o nome.
    const missingRecipient = await executeTool(member1, 'prepare_request', {
      title: 'Sem destinatário', description: 'Teste de segurança'
    });
    assert.ok(missingRecipient.error.includes('Informe o destinatário'));
    const unknownRecipient = await executeTool(member1, 'prepare_request', {
      title: 'Pessoa desconhecida', description: 'Teste', recipient_name: 'Pessoa inexistente'
    });
    assert.ok(unknownRecipient.error.includes('não encontrado'));

    // Revisão das permissões é obrigatória na confirmação, não só ao preparar.
    const revokedProposal = await executeTool(leader, 'prepare_task', {
      title: 'Não criar depois do rebaixamento', assignee_name:'Mariana Costa', validator_name:'Lucas Silva'
    });
    assert.ok(revokedProposal.requires_confirmation);
    await db.prepare("UPDATE users SET role='member' WHERE id='leader1'").run();
    await assert.rejects(confirmProposal(leader,revokedProposal.proposal_id), {status:403});

    const sessionProposal = await executeTool(member1, 'prepare_request', {
      title:'Proposta vinculada à sessão', description:'Exige a mesma sessão', recipient_name:'Mariana Costa'
    }, db, 'sessao-original');
    assert.equal(sessionProposal.requires_confirmation,true);
    await assert.rejects(confirmProposal(member1,sessionProposal.proposal_id,undefined,'outra-sessao'),{status:403});
    const secured = await confirmProposal(member1,sessionProposal.proposal_id,undefined,'sessao-original');
    assert.equal(secured.success,true);

    const revokedRecipient = await executeTool(member1, 'prepare_request', {
      title:'Destinatário desativado', description:'Não deve criar', recipient_name:'Mariana Costa'
    });
    await db.prepare("UPDATE users SET is_active=0 WHERE id='member2'").run();
    await assert.rejects(confirmProposal(member1,revokedRecipient.proposal_id), {status:409});
    await db.prepare("UPDATE users SET is_active=1 WHERE id='member2'").run();

    const noConsent = await call('/ai/assistant/chat', {
      user:'member1',method:'POST',body:{messages:[{role:'user',content:'Minhas tarefas'}]}
    });
    assert.equal(noConsent.status,400);



  } finally {
    await runtime.close();
    const resolved = path.resolve(temp);
    if (!resolved.startsWith(path.resolve(os.tmpdir()) + path.sep + 'checkpoint-assistant-test-')) {
      throw new Error('Unsafe test cleanup target');
    }
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

