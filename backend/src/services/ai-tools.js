'use strict';

const { randomUUID } = require('crypto');
const db = require('../database');
const { taskScope, requestScope, isManager, isAdminMaster, hasPermission, PERMISSIONS, canManageUser, canManageWorkUser, authorizedTaskAudience, authorizedRequestAudience } = require('./authorization');
const { resolveAiConfig, callGemini } = require('./ai');
const { notify } = require('./notifications');

const PROPOSAL_TTL_MS = 15 * 60 * 1000; // 15 minutos
const proposals = new Map();

function cleanExpiredProposals() {
  const now = Date.now();
  for (const [id, prop] of proposals.entries()) {
    if (prop.expires_at <= now) proposals.delete(id);
  }
}

function normalize(str) {
  return String(str || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

async function resolveUserByName(nameOrId, connection = db) {
  if (!nameOrId) return null;
  const raw = String(nameOrId).trim();
  const direct = await connection.prepare('SELECT id,name,role,position FROM users WHERE id=? AND is_active=1').get(raw);
  if (direct) return direct;

  const users = await connection.prepare('SELECT id,name,role,position FROM users WHERE is_active=1').all();
  const search = normalize(raw);
  const byExact = users.filter(u => normalize(u.name) === search);
  if (byExact.length === 1) return byExact[0];

  const byFirst = users.filter(u => normalize(u.name.split(/\s+/)[0]) === search);
  if (byFirst.length === 1) return byFirst[0];

  const byPrefix = users.filter(u => normalize(u.name).startsWith(search));
  if (byPrefix.length === 1) return byPrefix[0];

  const byContains = users.filter(u => normalize(u.name).includes(search));
  if (byContains.length === 1) return byContains[0];

  return null;
}

const toolDeclarations = [
  {
    name: 'list_my_tasks',
    description: 'Lista as tarefas visíveis ao usuário atual (como executor, validador ou gestor). Permite filtrar por tarefas atrasadas ou por status.',
    parameters: {
      type: 'OBJECT',
      properties: {
        overdue_only: { type: 'BOOLEAN', description: 'Se verdadeiro, retorna somente tarefas cujo prazo já venceu.' },
        status: { type: 'STRING', description: 'Status das tarefas: pending, executor_done, returned, approved ou all.' },
      },
    },
  },
  {
    name: 'summarize_work',
    description: 'Retorna um resumo quantitativo e os principais prazos das tarefas e chamados pendentes do usuário.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'search_my_requests',
    description: 'Lista solicitações/chamados criados pelo usuário ou sob sua responsabilidade.',
    parameters: {
      type: 'OBJECT',
      properties: {
        status: { type: 'STRING', description: 'Status: submitted, reviewing, needs_info, converted, rejected ou all.' },
      },
    },
  },
  {
    name: 'prepare_request',
    description: 'Prepara uma proposta de criação de solicitação/chamado para revisão e confirmação humana. NÃO cria diretamente.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Título claro da solicitação (máx. 180 caracteres).' },
        description: { type: 'STRING', description: 'Descrição detalhada da necessidade ou problema.' },
        category: { type: 'STRING', description: 'Categoria: general, technical, access, maintenance, administrative.' },
        priority: { type: 'STRING', description: 'Prioridade: low, medium, high.' },
        recipient_name: { type: 'STRING', description: 'Nome ou identificador do colaborador que atenderá o chamado.' },
      },
      required: ['title', 'description'],
    },
  },
  {
    name: 'prepare_task',
    description: 'Prepara uma proposta de criação de tarefa para revisão e confirmação humana. Permitido apenas para Líderes ou Admin Master.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING', description: 'Título da tarefa (máx. 180 caracteres).' },
        description: { type: 'STRING', description: 'Detalhamento do que deve ser feito.' },
        priority: { type: 'STRING', description: 'Prioridade: low, medium, high, critical.' },
        due_date: { type: 'STRING', description: 'Prazo limite no formato YYYY-MM-DD.' },
        assignee_name: { type: 'STRING', description: 'Nome do colaborador executor.' },
        validator_name: { type: 'STRING', description: 'Nome do colaborador validador (deve ser diferente do executor).' },
      },
      required: ['title', 'assignee_name', 'validator_name'],
    },
  },
];

async function executeTool(user, toolName, args = {}, connection = db, sessionId = null) {
  cleanExpiredProposals();

  if (toolName === 'list_my_tasks') {
    const scope = taskScope(user, 't');
    const where = [scope.sql];
    const params = [...scope.params];

    if (args.status && args.status !== 'all') {
      where.push('t.status=?');
      params.push(args.status);
    }
    const today = new Date().toISOString().slice(0, 10);
    if (args.overdue_only) {
      where.push("t.due_date IS NOT NULL AND t.due_date < ? AND t.status NOT IN ('approved')");
      params.push(today);
    }

    const rows = await connection.prepare(`SELECT t.id, t.title, t.priority, t.status, t.due_date,
      a.name AS assignee_name, v.name AS validator_name
      FROM tasks t
      LEFT JOIN users a ON a.id=t.assignee_id
      LEFT JOIN users v ON v.id=t.validator_id
      WHERE ${where.join(' AND ')}
      ORDER BY CASE WHEN t.due_date IS NOT NULL AND t.due_date < '${today}' THEN 0 ELSE 1 END,
        t.due_date ASC, t.created_at DESC LIMIT 15`).all(...params);

    return {
      count: rows.length,
      tasks: rows.map(r => ({
        id: r.id,
        title: r.title,
        priority: r.priority,
        status: r.status,
        due_date: r.due_date || 'Sem prazo definido',
        is_overdue: !!(r.due_date && r.due_date < today && r.status !== 'approved'),
        assignee: r.assignee_name || 'Não atribuído',
        validator: r.validator_name || 'Não atribuído',
        link: `#/tasks?id=${r.id}`,
      })),
    };
  }

  if (toolName === 'summarize_work') {
    const scope = taskScope(user, 't');
    const today = new Date().toISOString().slice(0, 10);
    const tasks = await connection.prepare(`SELECT t.id, t.title, t.status, t.due_date
      FROM tasks t WHERE ${scope.sql} AND t.status NOT IN ('approved')`).all(...scope.params);

    const overdue = tasks.filter(t => t.due_date && t.due_date < today);
    const reqScope = requestScope(user, 'r');
    const requests = await connection.prepare(`SELECT r.id, r.title, r.status
      FROM requests r WHERE ${reqScope.sql} AND r.status NOT IN ('converted', 'rejected')`).all(...reqScope.params);

    return {
      pending_tasks_count: tasks.length,
      overdue_tasks_count: overdue.length,
      pending_requests_count: requests.length,
      urgent_items: overdue.slice(0, 5).map(t => ({ id: t.id, title: t.title, due_date: t.due_date })),
    };
  }

  if (toolName === 'search_my_requests') {
    const scope = requestScope(user, 'r');
    const where = [scope.sql];
    const params = [...scope.params];

    if (args.status && args.status !== 'all') {
      where.push('r.status=?');
      params.push(args.status);
    }

    const rows = await connection.prepare(`SELECT r.id, r.title, r.category, r.priority, r.status, r.created_at,
      u.name AS requester_name, v.name AS recipient_name
      FROM requests r
      JOIN users u ON u.id=r.requester_id
      JOIN users v ON v.id=r.recipient_id
      WHERE ${where.join(' AND ')}
      ORDER BY r.updated_at DESC LIMIT 15`).all(...params);

    return {
      count: rows.length,
      requests: rows.map(r => ({
        id: r.id,
        title: r.title,
        category: r.category,
        priority: r.priority,
        status: r.status,
        requester: r.requester_name,
        recipient: r.recipient_name,
        link: `#/requests?id=${r.id}`,
      })),
    };
  }

  if (toolName === 'prepare_request') {
    let recipient = null;
    if (args.recipient_name) {
      recipient = await resolveUserByName(args.recipient_name, connection);
    }
    if (!recipient) {
      return { error: args.recipient_name
        ? `Destinatário "${String(args.recipient_name).slice(0, 80)}" não encontrado ou ambíguo. Informe o nome completo de uma pessoa ativa.`
        : 'Informe o destinatário da solicitação antes de criá-la. Nunca escolho uma pessoa automaticamente.' };
    }
    if (!String(args.title || '').trim() || !String(args.description || '').trim()) {
      return { error: 'Informe título e descrição para preparar uma solicitação.' };
    }

    const proposalId = randomUUID();
    const payload = {
      title: String(args.title || '').trim().slice(0, 180),
      description: String(args.description || '').trim().slice(0, 15000),
      category: ['general', 'technical', 'access', 'maintenance', 'administrative'].includes(args.category) ? args.category : 'general',
      priority: ['low', 'medium', 'high'].includes(args.priority) ? args.priority : 'medium',
      recipient_id: recipient ? recipient.id : null,
      recipient_name: recipient ? recipient.name : 'A definir',
    };

    const proposal = {
      id: proposalId,
      user_id: user.id,
      session_id: sessionId,
      action_type: 'create_request',
      payload,
      preview: {
        tipo: 'Solicitação de trabalho',
        titulo: payload.title,
        descricao: payload.description,
        categoria: payload.category,
        prioridade: payload.priority,
        destinatario: payload.recipient_name,
      },
      expires_at: Date.now() + PROPOSAL_TTL_MS,
    };

    proposals.set(proposalId, proposal);

    return {
      requires_confirmation: true,
      proposal_id: proposalId,
      preview: proposal.preview,
      message: 'Proposta de solicitação preparada. Revise os dados e clique em "Confirmar criação" para formalizar no sistema.',
    };
  }

  if (toolName === 'prepare_task') {
    if (!hasPermission(user,PERMISSIONS.MANAGE_TASKS)) {
      return {
        error: 'Permissão negada. Apenas Líderes ou Admin Master podem criar novas tarefas no sistema. Membros podem abrir uma solicitação para sua liderança.',
      };
    }

    const assignee = await resolveUserByName(args.assignee_name, connection);
    const validator = await resolveUserByName(args.validator_name, connection);

    if (!assignee) {
      return { error: `Colaborador executor "${args.assignee_name}" não foi encontrado no sistema.` };
    }
    if (!validator) {
      return { error: `Colaborador validador "${args.validator_name}" não foi encontrado no sistema.` };
    }
    if (assignee.id === validator.id) {
      return { error: 'O executor e o validador devem ser colaboradores diferentes.' };
    }

    if (!isAdminMaster(user) && isManager(user)) {
      const okAssignee = await canManageWorkUser(connection, user, assignee.id);
      const okValidator = await canManageWorkUser(connection, user, validator.id);
      if (!okAssignee || !okValidator) {
        return { error: 'O executor e o validador devem pertencer às equipes sob sua gestão.' };
      }
    }

    if (!String(args.title || '').trim()) return { error: 'Informe o título da tarefa.' };
    const proposalId = randomUUID();
    const payload = {
      title: String(args.title || '').trim().slice(0, 180),
      description: String(args.description || '').trim().slice(0, 12000),
      priority: ['low', 'medium', 'high', 'critical'].includes(args.priority) ? args.priority : 'medium',
      due_date: args.due_date && /^\d{4}-\d{2}-\d{2}$/.test(args.due_date) ? args.due_date : null,
      assignee_id: assignee.id,
      assignee_name: assignee.name,
      validator_id: validator.id,
      validator_name: validator.name,
    };

    const proposal = {
      id: proposalId,
      user_id: user.id,
      session_id: sessionId,
      action_type: 'create_task',
      payload,
      preview: {
        tipo: 'Tarefa operacional',
        titulo: payload.title,
        descricao: payload.description,
        prioridade: payload.priority,
        prazo: payload.due_date || 'Sem prazo definido',
        executor: payload.assignee_name,
        validador: payload.validator_name,
      },
      expires_at: Date.now() + PROPOSAL_TTL_MS,
    };

    proposals.set(proposalId, proposal);

    return {
      requires_confirmation: true,
      proposal_id: proposalId,
      preview: proposal.preview,
      message: 'Proposta de tarefa preparada. Revise os dados e clique em "Confirmar criação" para incluir na pauta.',
    };
  }

  return { error: `Ferramenta desconhecida: ${toolName}` };
}

async function confirmProposal(user, proposalId, broadcast, sessionId = null) {
  cleanExpiredProposals();
  const proposal = proposals.get(proposalId);

  if (!proposal) {
    const error = new Error('Esta proposta expirou ou já foi confirmada anteriormente.');
    error.status = 410;
    throw error;
  }

  if (proposal.user_id !== user.id) {
    const error = new Error('Esta proposta pertence a outra sessão de usuário.');
    error.status = 403;
    throw error;
  }

  if (proposal.session_id && proposal.session_id !== sessionId) {
    const error = new Error('Esta proposta pertence a outra sessão.');
    error.status = 403;
    throw error;
  }

  // Idempotência: remove antes da execução para impedir confirmação duplicada.
  proposals.delete(proposalId);

  // Nunca confiar apenas nas permissões/destinatários da etapa de preparação.
  const currentActor = await db.prepare('SELECT id,role,is_active FROM users WHERE id=?').get(user.id);
  if (!currentActor?.is_active) {
    const error = new Error('Conta desativada.'); error.status = 403; throw error;
  }

  if (proposal.action_type === 'create_request') {
    const p = proposal.payload;
    const requestId = randomUUID();
    const now = new Date().toISOString();

    await db.transaction(async tx => {
      const recipient = await tx.prepare('SELECT id FROM users WHERE id=? AND is_active=1').get(p.recipient_id);
      if (!recipient) {
        const error = new Error('Destinatário indisponível. Revise a proposta.'); error.status = 409; throw error;
      }
      await tx.prepare(`INSERT INTO requests
        (id,requester_id,recipient_id,title,description,category,priority,checklist,status,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
        .run(requestId, user.id, p.recipient_id, p.title, p.description, p.category, p.priority, '[]', 'submitted', now, now);

      await tx.prepare(`INSERT INTO request_history(id,request_id,user_id,action,content,created_at)
        VALUES(?,?,?,?,?,?)`)
        .run(randomUUID(), requestId, user.id, 'submitted', 'Solicitação aberta através do Assistente CheckPoint.', now);
    });

    const fullRequest = await db.prepare('SELECT r.*,u.name AS requester_name,v.name AS recipient_name FROM requests r JOIN users u ON u.id=r.requester_id JOIN users v ON v.id=r.recipient_id WHERE r.id=?').get(requestId);
    broadcast?.({ type: 'request_created', data: { ...fullRequest, checklist: [] } }, await authorizedRequestAudience(db, fullRequest));
    await notify([p.recipient_id], {
      type: 'request_received',
      title: 'Nova solicitação recebida',
      body: `${user.name} abriu a solicitação: ${p.title}`,
      resource: 'requests',
      resource_id: requestId,
    });

    return {
      success: true,
      action_type: 'create_request',
      created_id: requestId,
      title: p.title,
      link: `#/requests?id=${requestId}`,
      message: 'Solicitação criada com sucesso!',
    };
  }

  if (proposal.action_type === 'create_task') {
    const p = proposal.payload;
    const taskId = randomUUID();
    const now = new Date().toISOString();

    await db.transaction(async tx => {
      const actor = await tx.prepare('SELECT u.id,u.role,u.is_active,COALESCE(ac.manage_users,0) AS can_manage_users,COALESCE(ac.manage_tasks,0) AS can_manage_tasks FROM users u LEFT JOIN admin_capabilities ac ON ac.user_id=u.id WHERE u.id=?').get(user.id);
      if (!actor?.is_active || !hasPermission(actor,PERMISSIONS.MANAGE_TASKS)) {
        const error = new Error('Você não possui mais permissão para criar tarefas.'); error.status = 403; throw error;
      }
      const assignee = await tx.prepare('SELECT id FROM users WHERE id=? AND is_active=1').get(p.assignee_id);
      const validator = await tx.prepare('SELECT id FROM users WHERE id=? AND is_active=1').get(p.validator_id);
      if (!assignee || !validator || p.assignee_id === p.validator_id) {
        const error = new Error('Executor ou validador indisponível. Revise a proposta.'); error.status = 409; throw error;
      }
      if (!isAdminMaster(actor) && (!await canManageWorkUser(tx, actor, p.assignee_id) || !await canManageWorkUser(tx, actor, p.validator_id))) {
        const error = new Error('A equipe mudou e você perdeu autorização para esta atribuição.'); error.status = 403; throw error;
      }
      await tx.prepare(`INSERT INTO tasks
        (id,assignee_id,validator_id,created_by,title,description,priority,status,due_date,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .run(taskId, p.assignee_id, p.validator_id, user.id, p.title, p.description, p.priority, 'pending', p.due_date, now);

      await tx.prepare(`INSERT INTO task_comments(id,task_id,user_id,content,type,created_at)
        VALUES(?,?,?,?,?,?)`)
        .run(randomUUID(), taskId, user.id, 'Tarefa criada através do Assistente CheckPoint.', 'comment', now);
    });

    const fullTask = await db.prepare('SELECT t.*,a.name AS assignee_name,v.name AS validator_name,c.name AS created_by_name FROM tasks t LEFT JOIN users a ON a.id=t.assignee_id LEFT JOIN users v ON v.id=t.validator_id LEFT JOIN users c ON c.id=t.created_by WHERE t.id=?').get(taskId);
    broadcast?.({ type: 'task_created', data: fullTask }, await authorizedTaskAudience(db, fullTask));
    await notify([p.assignee_id], {
      type: 'task_assigned',
      title: 'Nova tarefa atribuída',
      body: `${user.name} atribuiu a você a tarefa: ${p.title}`,
      resource: 'tasks',
      resource_id: taskId,
    });
    if (p.validator_id !== p.assignee_id) {
      await notify([p.validator_id], {
        type: 'task_assigned',
        title: 'Você é o validador',
        body: `Tarefa para validar: ${p.title}`,
        resource: 'tasks',
        resource_id: taskId,
      });
    }

    return {
      success: true,
      action_type: 'create_task',
      created_id: taskId,
      title: p.title,
      link: `#/tasks?id=${taskId}`,
      message: 'Tarefa criada com sucesso!',
    };
  }

  throw new Error('Tipo de ação desconhecido.');
}

async function chatWithAssistant(user, messages = [], { broadcast, connection = db, sessionId = null } = {}) {
  const config = await resolveAiConfig('assistant', connection);
  if (!config.available) {
    return {
      reply: 'O Assistente CheckPoint está temporariamente desativado ou não configurado pela administração. Um Admin Master pode habilitá-lo em Configurações > Inteligência Artificial.',
      status: 'unavailable',
    };
  }

  const systemInstruction = `Você é o Assistente CheckPoint do sistema CheckPoint COSMOS, integrado ao workspace corporativo.
Seu papel é responder dúvidas operacionais e ajudar colaboradores a gerenciar suas tarefas e solicitações de forma objetiva, educada e segura, em português brasileiro.
Diretrizes fundamentais:
1. Você trabalha estritamente com dados reais autorizados do sistema. Nunca invente tarefas, prazos, pessoas ou chamados.
2. Utilize as ferramentas disponíveis para consultar dados ou para preparar ações.
3. Se o usuário pedir para listar ou resumir suas pendências, use list_my_tasks ou summarize_work.
4. Se o usuário pedir para criar ou abrir uma solicitação/chamado, use prepare_request.
5. Se o usuário pedir para criar uma tarefa, use prepare_task (apenas gestores têm permissão).
6. Nenhuma alteração real no banco de dados acontece sem confirmação prévia explícita do usuário. Suas ferramentas de escrita apenas preparam propostas para revisão humana.
7. O colaborador atual conectado é: ${user.name} (Papel: ${user.role}).`;

  if (config.provider === 'gemini') {
    // Formata o histórico de mensagens para o Gemini
    const contents = [];
    for (const msg of messages.slice(-10)) {
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(msg.content || '') }],
      });
    }

    if (!contents.length || contents[contents.length - 1].role !== 'user') {
      contents.push({ role: 'user', parts: [{ text: 'Olá!' }] });
    }

    const payload = {
      contents,
      systemInstruction: {
        parts: [{ text: systemInstruction }],
      },
      tools: [{
        functionDeclarations: toolDeclarations,
      }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 2048,
      },
    };

    const firstRes = await callGemini(config.model, config.key, payload);
    const candidate = firstRes?.candidates?.[0];
    const functionCall = candidate?.content?.parts?.find(p => p.functionCall)?.functionCall;

    if (!functionCall) {
      const textReply = candidate?.content?.parts?.map(p => p.text).filter(Boolean).join('\n') || 'Como posso ajudar com suas tarefas hoje?';
      return { reply: textReply };
    }

    // Executa a função chamada
    const toolResult = await executeTool(user, functionCall.name, functionCall.args || {}, connection, sessionId);

    // Se gerou proposta de alteração que exige confirmação humana, retorna diretamente
    if (toolResult.requires_confirmation) {
      return {
        reply: toolResult.message,
        proposal: {
          id: toolResult.proposal_id,
          preview: toolResult.preview,
        },
      };
    }

    if (toolResult.error) {
      return { reply: toolResult.error };
    }

    // Para ferramentas de leitura, faz o loop de retorno para o Gemini formular a resposta final
    contents.push(candidate.content);
    contents.push({
      role: 'user',
      parts: [{
        functionResponse: {
          name: functionCall.name,
          response: toolResult,
        },
      }],
    });

    const secondRes = await callGemini(config.model, config.key, {
      contents,
      systemInstruction: { parts: [{ text: systemInstruction }] },
      generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
    });

    const finalReply = secondRes?.candidates?.[0]?.content?.parts?.map(p => p.text).filter(Boolean).join('\n') || 'Informações consultadas com sucesso.';
    return {
      reply: finalReply,
      items: toolResult.tasks || toolResult.requests || undefined,
    };
  }

  // Fallback para provedores compatíveis
  return {
    reply: 'O Assistente CheckPoint está operando com um provedor sem suporte a chamadas de ferramentas automáticas.',
  };
}

module.exports = {
  chatWithAssistant,
  confirmProposal,
  executeTool,
  toolDeclarations,
  proposals,
};
