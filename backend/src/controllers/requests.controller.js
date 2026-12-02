'use strict';
const { randomUUID } = require('crypto');
const db = require('../database');
const { fail, text, choice, date } = require('../services/validation');
const { saveFile, removeFile, publicFile, serveFile } = require('../services/files');
const { notify } = require('../services/notifications');
const { isAdminMaster, isAdmin, isManager, hasPermission, PERMISSIONS, canManageUser, canManageWorkUser, canManageTeamMember, canReadTask, requestScope, authorizedTaskAudience, authorizedRequestAudience } = require('../services/authorization');

const categories = ['general', 'technical', 'access', 'maintenance', 'administrative'];
const priorities = ['low', 'medium', 'high'];
const base = `SELECT r.*,u.name AS requester_name,v.name AS recipient_name,t.status AS task_status
  FROM requests r JOIN users u ON u.id=r.requester_id JOIN users v ON v.id=r.recipient_id
  LEFT JOIN tasks t ON t.id=r.task_id`;
function decode(row) { return { ...row, checklist: JSON.parse(row.checklist || '[]') }; }
async function getAuthorized(id, user, connection = db) {
  const row = await connection.prepare(`${base} WHERE r.id=?`).get(id);
  if (!row) fail('Solicitação não encontrada.', 404);
  const participant = row.requester_id === user.id || row.recipient_id === user.id ||
    !!await connection.prepare('SELECT 1 FROM request_participants WHERE request_id=? AND user_id=?').get(row.id,user.id);
  const manager = isAdminMaster(user) || (isManager(user) && (
    await canManageUser(connection, user, row.requester_id) || await canManageUser(connection, user, row.recipient_id) || await canManageWorkUser(connection, user, row.requester_id) || await canManageWorkUser(connection, user, row.recipient_id)
  ));
  if (!participant && !manager) fail('Solicitação não encontrada.', 404);
  return row;
}
async function activeUser(id, connection = db) {
  if (typeof id !== 'string' || !await connection.prepare("SELECT id FROM users WHERE id=? AND is_active=1 AND admission_status='active' AND role!='guest'").get(id)) fail('Colaborador indisponível.');
}
async function history(connection, requestId, userId, action, content) {
  await connection.prepare('INSERT INTO request_history(id,request_id,user_id,action,content,created_at) VALUES(?,?,?,?,?,?)')
    .run(randomUUID(), requestId, userId, action, content, new Date().toISOString());
}
async function list(req, res) {
  const access = requestScope(req.user, 'r');
  const rows = await db.prepare(`${base} WHERE ${access.sql} ORDER BY r.updated_at DESC`).all(...access.params);
  res.json(rows.map(decode));
}
async function get(req, res) {
  const row = await getAuthorized(req.params.id, req.user);
  const events = await db.prepare(`SELECT h.*,u.name AS author_name FROM request_history h
    JOIN users u ON u.id=h.user_id WHERE h.request_id=? ORDER BY h.created_at ASC`).all(row.id);
  const attachments = await db.prepare('SELECT * FROM request_attachments WHERE request_id=?').all(row.id);
  const task = row.task_id ? await db.prepare('SELECT assignee_id,validator_id FROM tasks WHERE id=?').get(row.task_id) : null;
  const taskVisible = !!task && await canReadTask(db, req.user, task);
  res.json({ ...decode(row), task_visible: taskVisible, history: events, attachments: attachments.map(file => ({ ...publicFile(file),
    download_url: `/api/requests/${row.id}/attachments/${file.id}/download`,
    preview_url: `/api/requests/${row.id}/attachments/${file.id}/preview` })) });
}
async function create(req, res) {
  const title = text(req.body.title, 'Título', 180, true);
  const description = text(req.body.description, 'Descrição', 15000, true);
  const category = choice(req.body.category, categories, 'Categoria', 'general');
  const priority = choice(req.body.priority, priorities, 'Prioridade', 'medium');
  const desiredDate = date(req.body.desired_date);
  const recipientId = text(req.body.recipient_id, 'Destinatário', 100, true);
  await activeUser(recipientId);
  let checklist = req.body.checklist || [];
  if (typeof checklist === 'string') { try { checklist = JSON.parse(checklist); } catch { fail('Checklist inválido.'); } }
  if (!Array.isArray(checklist) || checklist.length > 30) fail('Checklist inválido.');
  checklist = checklist.map(item => text(item, 'Item de checklist', 500, true));
  const id = randomUUID();
  const now = new Date().toISOString();
  const files = [];
  try {
    for (const file of req.files || []) files.push(await saveFile(file, { allowAudio: true }));
    await db.transaction(async tx => {
      await tx.prepare(`INSERT INTO requests(id,requester_id,recipient_id,title,description,category,priority,desired_date,checklist,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id, req.user.id, recipientId, title, description, category, priority, desiredDate, JSON.stringify(checklist), now, now);
      for (const file of files) await tx.prepare(`INSERT INTO request_attachments(id,request_id,file_name,file_path,file_type,file_size,created_at)
        VALUES(?,?,?,?,?,?,?)`).run(randomUUID(), id, file.file_name, file.file_path, file.file_type, file.file_size, now);
      await tx.prepare('INSERT OR IGNORE INTO request_participants(request_id,user_id) VALUES(?,?),(?,?)')
        .run(id,req.user.id,id,recipientId);
      await history(tx, id, req.user.id, 'submitted', 'Solicitação revisada e enviada pelo solicitante.');
    });
  } catch (error) { await Promise.all(files.map(removeFile)); throw error; }
  const row = await getAuthorized(id, req.user);
  await notify([recipientId], { type: 'request_received', title: 'Nova solicitação', body: title, resource: 'requests', resource_id: id }, req.app);
  req.app.locals.broadcast?.({ type: 'request_created', data: decode(row) }, await authorizedRequestAudience(db, row));
  res.status(201).json(decode(row));
}
async function routeRequest(req,res){
  const action=choice(req.body?.action,['accept','forward'],'Ação');
  const targetId=action==='forward'?text(req.body?.target_id,'Novo responsável',100,true):null;
  const message=typeof req.body?.message==='string'?text(req.body.message,'Motivo',800):null;
  let oldRecipient;
  await db.transaction(async tx=>{
    const row=await getAuthorized(req.params.id,req.user,tx);
    if(row.task_id || ['converted','rejected'].includes(row.status))fail('Solicitação já encerrada.',409);
    // O destinatário decide se aceita ou encaminha; o Master pode corrigir o encaminhamento.
    if(row.recipient_id!==req.user.id && !isAdminMaster(req.user))fail('Somente o responsável atual pode aceitar ou encaminhar o pedido.',403);
    oldRecipient=row.recipient_id;
    if(action==='accept'){
      if(row.status==='reviewing')fail('Esta solicitação já foi aceita.',409);
      await tx.prepare("UPDATE requests SET status='reviewing',updated_at=? WHERE id=?").run(new Date().toISOString(),row.id);
      await history(tx,row.id,req.user.id,'accepted',message||'Responsável aceitou analisar a solicitação.');
    }else{
      if(!targetId || targetId===row.recipient_id || targetId===row.requester_id)fail('Escolha outro responsável ativo.',400);
      await activeUser(targetId,tx);
      await tx.prepare("UPDATE requests SET recipient_id=?,status='submitted',updated_at=? WHERE id=?").run(targetId,new Date().toISOString(),row.id);
      await tx.prepare('INSERT OR IGNORE INTO request_participants(request_id,user_id) VALUES(?,?)').run(row.id,targetId);
      await history(tx,row.id,req.user.id,'forwarded',message||'Solicitação encaminhada para outro responsável.');
    }
  });
  const updated=await getAuthorized(req.params.id,req.user);
  await notify([updated.requester_id,oldRecipient,updated.recipient_id],{
    type:action==='accept'?'request_accepted':'request_forwarded',
    title:action==='accept'?'Solicitação aceita':'Novo responsável pela solicitação',
    body:updated.title,resource:'requests',resource_id:updated.id,
  },req.app);
  req.app.locals.broadcast?.({type:'request_updated',data:decode(updated)},await authorizedRequestAudience(db,updated));
  res.json(decode(updated));
}
async function respond(req, res) {
  const message = text(req.body.message, 'Resposta', 8000, true);
  await db.transaction(async tx => {
    const row = await getAuthorized(req.params.id, req.user, tx);
    if (['rejected','converted'].includes(row.status)) fail('Esta solicitação já foi encerrada.', 409);
    const manager = (hasPermission(req.user,PERMISSIONS.MANAGE_TASKS) && (isAdminMaster(req.user) || await canManageWorkUser(tx,req.user,row.requester_id) || await canManageWorkUser(tx,req.user,row.recipient_id))) || req.user.id === row.recipient_id;
    let status = row.status;
    if (req.body.status != null) {
      if (!manager) fail('Somente o responsável pode mudar o encaminhamento.', 403);
      status = choice(req.body.status, ['needs_info','rejected'], 'Encaminhamento');
    } else if (req.user.id === row.requester_id && row.status === 'needs_info') status = 'submitted';
    await tx.prepare('UPDATE requests SET status=?,updated_at=? WHERE id=?').run(status, new Date().toISOString(), row.id);
    await history(tx, row.id, req.user.id, req.body.status || 'reply', message);
  });
  const updated = await getAuthorized(req.params.id, req.user);
  await notify([updated.requester_id,updated.recipient_id].filter(id => id !== req.user.id), {
    type: 'request_responded', title: 'Solicitação atualizada', body: updated.title, resource: 'requests', resource_id: updated.id
  }, req.app);
  req.app.locals.broadcast?.({ type: 'request_updated', data: decode(updated) }, await authorizedRequestAudience(db, updated));
  res.json(decode(updated));
}
async function convert(req, res) {
  if (!hasPermission(req.user,PERMISSIONS.MANAGE_TASKS)) fail('Sem permissão para converter solicitações em tarefas.', 403);
  const assigneeId = text(req.body.assignee_id, 'Executor', 100, true);
  const validatorId = text(req.body.validator_id, 'Validador', 100, true);
  if (assigneeId === validatorId) fail('Executor e validador precisam ser diferentes.');
  // Administradores com permissão operacional podem coordenar solicitações entre departamentos.
  if (!isAdminMaster(req.user) && !isAdmin(req.user) && (!await canManageWorkUser(db, req.user, assigneeId) || !await canManageWorkUser(db, req.user, validatorId))) {
    fail('Executor e validador precisam pertencer ao escopo das suas equipes.', 403);
  }
  const taskId = randomUUID();
  const finalValidatorId=typeof req.body?.final_validator_id==='string' ? req.body.final_validator_id.trim() : '';
  await db.transaction(async tx => {
    const row = await getAuthorized(req.params.id, req.user, tx);
    if (row.status!=='reviewing'||row.task_id) fail('O destinatário precisa aceitar o pedido antes da criação de uma tarefa.', 409);
    if(row.recipient_id!==req.user.id && !isAdminMaster(req.user))fail('Somente o responsável que aceitou pode encaminhar para tarefa.',403);
    await activeUser(assigneeId, tx);
    await activeUser(validatorId, tx);
    // Converter solicitação em tarefa não pode escapar da hierarquia aplicada
    // pelo endpoint de criação direta. Pedir ajuda a um superior é permitido;
    // impor uma tarefa a ele não é.
    if (!isAdminMaster(req.user)) {
      const rank = {guest:0,employee:1,manager:2,admin:3,admin_master:4};
      const assignees=await tx.prepare('SELECT id,role FROM users WHERE id IN (?,?)').all(assigneeId,validatorId);
      if (assignees.some(person=>(rank[person.role]||0)>(rank[req.user.role]||0)))
        fail('Você não pode atribuir tarefas a pessoas acima do seu nível. Envie uma solicitação.',403);
    }
    const validator=await tx.prepare('SELECT role FROM users WHERE id=?').get(validatorId);
    if(validator?.role==='employee'){
      if(!finalValidatorId || finalValidatorId===validatorId || finalValidatorId===assigneeId)
        fail('Quando um funcionário valida, informe um Gestor ou Admin diferente para a aprovação final.',400);
      await activeUser(finalValidatorId,tx);
      const supervisor=await tx.prepare('SELECT id,role FROM users WHERE id=?').get(finalValidatorId);
      if(!supervisor || !['manager','admin','admin_master'].includes(supervisor.role))fail('A validação final exige um Gestor ou Admin.',400);
      if (!isAdminMaster(req.user) &&
        ({manager:2,admin:3,admin_master:4}[supervisor.role]||0) >
          ({employee:1,manager:2,admin:3,admin_master:4}[req.user.role]||0))
        fail('Você não pode impor validação a pessoas acima do seu nível. Envie uma solicitação.',403);
      if(supervisor.role==='manager' && !await canManageTeamMember(tx,supervisor,validatorId))
        fail('O Gestor final precisa supervisionar a equipe do funcionário validador.',403);
    }else if(finalValidatorId)fail('Validação final extra só é necessária quando o primeiro validador é Funcionário.',400);
    const priority = choice(req.body.priority, priorities, 'Prioridade', row.priority);
    const dueDate = date(req.body.due_date === undefined ? row.desired_date : req.body.due_date);
    const checklist = JSON.parse(row.checklist || '[]');
    const description = row.description + (checklist.length ? '\n\nChecklist:\n' + checklist.map(x => `- ${x}`).join('\n') : '');
    await tx.prepare(`INSERT INTO tasks(id,assignee_id,validator_id,final_validator_id,created_by,title,description,priority,status,due_date)
      VALUES(?,?,?,?,?,?,?,?,'pending',?)`).run(taskId, assigneeId, validatorId, finalValidatorId||null, req.user.id, row.title, description, priority, dueDate);
    await tx.prepare('INSERT INTO task_comments(id,task_id,user_id,content,type) VALUES(?,?,?,?,?)')
      .run(randomUUID(), taskId, req.user.id, `Criada a partir da solicitação ${row.id}.`, 'comment');
    await tx.prepare("UPDATE requests SET status='converted',task_id=?,updated_at=? WHERE id=?")
      .run(taskId, new Date().toISOString(), row.id);
    await history(tx, row.id, req.user.id, 'converted', 'O líder revisou o encaminhamento e criou uma tarefa com duplo check-in.');
  });
  const row = await getAuthorized(req.params.id, req.user);
  const task = await db.prepare('SELECT * FROM tasks WHERE id=?').get(taskId);
  await notify([assigneeId,validatorId,...(finalValidatorId?[finalValidatorId]:[])], { type: 'task_assigned', title: 'Nova tarefa atribuída', body: task.title, resource: 'tasks', resource_id: taskId }, req.app);
  await notify([row.requester_id,row.recipient_id], { type: 'request_converted', title: 'Solicitação encaminhada', body: row.title, resource: 'requests', resource_id: row.id }, req.app);
  req.app.locals.broadcast?.({ type: 'task_created', data: task }, await authorizedTaskAudience(db, task));
  req.app.locals.broadcast?.({ type: 'request_updated', data: decode(row) }, await authorizedRequestAudience(db, row));
  res.status(201).json({ request: decode(row), task });
}
async function attachment(req, res) {
  const row = await getAuthorized(req.params.id, req.user);
  const file = await db.prepare('SELECT * FROM request_attachments WHERE id=? AND request_id=?').get(req.params.attachmentId, row.id);
  if (!file) fail('Anexo não encontrado.', 404);
  await serveFile(res, file, req.path.endsWith('/preview'));
}
module.exports = { list, get, create, respond, routeRequest, convert, attachment, categories, priorities };
