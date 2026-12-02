const { randomUUID } = require('crypto');
const db = require('../database');
const { notify } = require('../services/notifications');
const { upload, validateFile, saveFile, removeFile, serveFile } = require('../services/files');
const { isAdminMaster, isManager, hasPermission, PERMISSIONS, taskScope, canReadTask, canManageWorkUser, authorizedTaskAudience } = require('../services/authorization');
const BASE_QUERY = `SELECT t.*,
  (SELECT COUNT(*) FROM task_comments vc JOIN task_comment_attachments va ON va.comment_id=vc.id
    WHERE vc.task_id=t.id AND vc.type='voice_briefing' AND va.file_type LIKE 'audio/%') AS voice_briefing_count, a.name AS assignee_name,a.avatar AS assignee_avatar,a.position AS assignee_position,
  v.name AS validator_name,v.avatar AS validator_avatar,c.name AS created_by_name,
  fv.name AS final_validator_name
  FROM tasks t LEFT JOIN users a ON a.id=t.assignee_id LEFT JOIN users v ON v.id=t.validator_id
  LEFT JOIN users fv ON fv.id=t.final_validator_id LEFT JOIN users c ON c.id=t.created_by`;
const fail = (status, message) => { const error = new Error(message); error.status = status; throw error; };
const wrap = fn => async (req, res, next) => { try { await fn(req, res); } catch (error) { next(error); } };
async function canRead(user, task) { return canReadTask(db, user, task); }
function scope(user, alias = 't') {
  return taskScope(user, alias);
}
function text(value, name, max, required = false) {
  if (value == null && !required) return null;
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(400, name + ' inválido.');
  return value.trim();
}
function date(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) fail(400, 'Prazo inválido.');
  return value;
}
async function validateTask(body, existing, actor) {
  const data = {
    title: text(body.title === undefined ? existing?.title : body.title, 'Título', 180, true),
    description: text(body.description === undefined ? existing?.description : body.description, 'Descrição', 12000),
    assignee_id: body.assignee_id === undefined ? existing?.assignee_id : body.assignee_id,
    validator_id: body.validator_id === undefined ? existing?.validator_id : body.validator_id,
    priority: body.priority === undefined ? existing?.priority || 'medium' : body.priority,
    due_date: date(body.due_date === undefined ? existing?.due_date : body.due_date),
  };
  if (!['low', 'medium', 'high', 'critical'].includes(data.priority)) fail(400, 'Prioridade inválida.');
  if (typeof data.assignee_id !== 'string' || typeof data.validator_id !== 'string') fail(400, 'Escolha executor e validador.');
  const personal = data.assignee_id === data.validator_id;
  // Tarefas pessoais nunca podem ser criadas para outra pessoa, nem por um Master.
  if(personal && (data.assignee_id!==actor?.id || (existing && existing.is_personal!==1)))
    fail(400, 'Para uma tarefa pessoal, você deve ser o executor.');
  if(existing?.is_personal && !personal)fail(400,'Uma tarefa pessoal não pode virar uma tarefa delegada por edição.');
  if(existing && !existing.is_personal && personal)fail(400,'Uma tarefa delegada não pode virar pessoal por edição.');
  const people = await db.prepare('SELECT id,role FROM users WHERE is_active=1 AND id IN (?,?)').all(data.assignee_id, data.validator_id);
  if (people.length !== (personal?1:2) || people.some(p=>p.role==='guest')) fail(400, 'Executor ou validador indisponível.');
  if (actor && !isAdminMaster(actor)) {
    const order={employee:1,manager:2,admin:3,admin_master:4};
    if (people.some(person=>(order[person.role]||0)>(order[actor.role]||0)))
      fail(403,'Você não pode atribuir tarefas a pessoas acima do seu nível. Envie uma solicitação.');
  }
  if (actor && isManager(actor) && !isAdminMaster(actor)) {
    if (!await canManageWorkUser(db, actor, data.assignee_id) || !await canManageWorkUser(db, actor, data.validator_id)) {
      fail(403, 'Executor e validador precisam pertencer ao escopo das suas equipes.');
    }
  }
  return {...data,is_personal:personal?1:0};
}
async function getAccessible(user, id) {
  const task = await db.prepare(BASE_QUERY + ' WHERE t.id=?').get(id);
  if (!task || !await canRead(user, task)) fail(404, 'Tarefa não encontrada.');
  return task;
}
async function history(id, user, content, type) {
  await db.prepare('INSERT INTO task_comments(id,task_id,user_id,content,type,created_at) VALUES(?,?,?,?,?,?)').run(randomUUID(), id, user.id, content, type, new Date().toISOString());
}
// Attach the original voice instruction and its Gemini transcription to the task.
// Both are protected by the same task-access checks as comments/attachments.
function voiceBriefing(req) {
  if (!req.file) {
    if (req.body?.voice_transcript) fail(400, 'Envie a gravação junto da transcrição.');
    return null;
  }
  validateFile(req.file, { allowAudio: true, audioOnly: true });
  const transcript = text(req.body?.voice_transcript, 'Transcrição da gravação', 12000, true);
  return { transcript };
}
async function insertVoiceBriefing(tx,taskId,userId,transcript,saved) {
  const commentId=randomUUID(),now=new Date().toISOString();
  await tx.prepare('INSERT INTO task_comments(id,task_id,user_id,content,type,created_at) VALUES(?,?,?,?,?,?)')
    .run(commentId,taskId,userId,transcript,'voice_briefing',now);
  await tx.prepare(`INSERT INTO task_comment_attachments(id,comment_id,file_name,file_path,file_type,file_size,created_at)
    VALUES(?,?,?,?,?,?,?)`).run(randomUUID(),commentId,saved.file_name,saved.file_path,saved.file_type,saved.file_size,now);
}
async function publish(req, type, task, extraUsers = []) {
  req.app.locals.broadcast?.({ type, data: type === 'task_deleted' ? { id: task.id } : task }, [...new Set([...(await authorizedTaskAudience(db, task)), ...extraUsers])]);
}
const listTasks = wrap(async (req, res) => {
  const access = scope(req.user);
  const where = [access.sql], params = [...access.params];
  for (const name of ['status', 'priority', 'assignee_id', 'validator_id']) {
    if (req.query[name]) { where.push('t.' + name + '=?'); params.push(req.query[name]); }
  }
  if (req.query.mine === 'true' && isManager(req.user)) {
    where.push('(t.assignee_id=? OR t.validator_id=?)'); params.push(req.user.id, req.user.id);
  }
  if (req.query.q) { where.push('(t.title LIKE ? OR t.description LIKE ?)'); const q = '%' + String(req.query.q).slice(0, 200) + '%'; params.push(q, q); }
  const sorts = { due_date: 't.due_date IS NULL,t.due_date', priority: "CASE t.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,t.due_date", status: "CASE t.status WHEN 'returned' THEN 0 WHEN 'executor_done' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END,t.due_date", created_at: 't.created_at DESC' };
  res.json(await db.prepare(BASE_QUERY + ' WHERE ' + where.join(' AND ') + ' ORDER BY ' + (sorts[req.query.sort] || sorts.status)).all(...params));
});
const getTaskStats = wrap(async (req, res) => {
  const access = scope(req.user);
  const stats = await db.prepare(`SELECT COUNT(*) total,
    COALESCE(SUM(t.status='pending'),0) pending, COALESCE(SUM(t.status='executor_done'),0) executor_done,
    COALESCE(SUM(t.status='approved'),0) approved, COALESCE(SUM(t.status='returned'),0) returned,
    COALESCE(SUM(t.due_date < date('now') AND t.status!='approved'),0) overdue
    FROM tasks t WHERE ${access.sql}`).get(...access.params);
  res.json(stats);
});
const listPendingValidation = wrap(async (req, res) => {
  res.json(await db.prepare(BASE_QUERY + " WHERE t.validator_id=? AND t.status='executor_done' ORDER BY t.executor_checkin_at").all(req.user.id));
});
const getTask = wrap(async (req, res) => {
  const task = await getAccessible(req.user, req.params.id);
  const comments = await db.prepare(`SELECT tc.*,u.name AS author_name,u.avatar AS author_avatar FROM task_comments tc
    JOIN users u ON u.id=tc.user_id WHERE tc.task_id=? ORDER BY tc.created_at,tc.rowid`).all(task.id);
  const attachments=await db.prepare(`SELECT f.id,f.comment_id,f.file_name,f.file_type,f.file_size,f.created_at
    FROM task_comment_attachments f JOIN task_comments tc ON tc.id=f.comment_id WHERE tc.task_id=? ORDER BY f.created_at`).all(task.id);
  res.json({ ...task, comments:comments.map(c=>({...c,attachments:attachments.filter(f=>f.comment_id===c.id)})) });
});
const getActivity = wrap(async (req, res) => {
  const access = scope(req.user);
  res.json(await db.prepare(`SELECT tc.*,u.name AS author_name,u.avatar AS author_avatar,t.title AS task_title
    FROM task_comments tc JOIN users u ON u.id=tc.user_id JOIN tasks t ON t.id=tc.task_id
    WHERE ${access.sql} ORDER BY tc.created_at DESC,tc.rowid DESC LIMIT 30`).all(...access.params));
});
const createTask = wrap(async (req, res) => {
  const own = req.body?.assignee_id===req.user.id && req.body?.validator_id===req.user.id;
  if (!own && !hasPermission(req.user,PERMISSIONS.MANAGE_TASKS)) fail(403, 'Sem permissão para criar tarefas delegadas.');
  const voice=voiceBriefing(req);
  const data=await validateTask(req.body, undefined, req.user);
  const id='t-'+randomUUID();
  // File is saved before the transaction and removed if the DB operation fails.
  const saved=voice ? await saveFile(req.file,{allowAudio:true,audioOnly:true}) : null;
  let task;
  try {
    task=await db.transaction(async tx=>{
      await tx.prepare(`INSERT INTO tasks(id,assignee_id,validator_id,created_by,title,description,priority,status,due_date,is_personal)
        VALUES(?,?,?,?,?,?,?,'pending',?,?)`).run(id,data.assignee_id,data.validator_id,req.user.id,data.title,data.description,data.priority,data.due_date,data.is_personal);
      await tx.prepare('INSERT INTO task_comments(id,task_id,user_id,content,type,created_at) VALUES(?,?,?,?,?,?)')
        .run(randomUUID(),id,req.user.id,data.is_personal?'Tarefa pessoal criada.':'Tarefa criada e atribuída.','created',new Date().toISOString());
      if(saved) await insertVoiceBriefing(tx,id,req.user.id,voice.transcript,saved);
      await notify([data.assignee_id], {type:'task_assigned',title:'Nova tarefa atribuída',body:data.title,resource:'tasks',resource_id:id});
      return tx.prepare(BASE_QUERY+' WHERE t.id=?').get(id);
    });
  } catch(error) { if(saved)await removeFile(saved); throw error; }
  await publish(req, 'task_created', task);
  res.status(201).json(task);
});
const updateTask = wrap(async (req, res) => {
  const voice=voiceBriefing(req);
  let previous,saved=null,task;
  try { task = await db.transaction(async tx => {
    previous = await getAccessible(req.user, req.params.id);
    if(!hasPermission(req.user,PERMISSIONS.MANAGE_TASKS) && !(previous.is_personal && previous.assignee_id===req.user.id))fail(403,'Sem permissão para editar esta tarefa.');
    if (!['pending', 'returned'].includes(previous.status)) fail(409, 'Só é possível editar tarefas pendentes ou devolvidas.');
    const data = await validateTask(req.body, previous, req.user);
    await db.prepare('UPDATE tasks SET title=?,description=?,priority=?,due_date=?,assignee_id=?,validator_id=? WHERE id=?')
      .run(data.title, data.description, data.priority, data.due_date, data.assignee_id, data.validator_id, previous.id);
    await history(previous.id, req.user, 'Informações da tarefa atualizadas.', 'updated');
    if(voice){saved=await saveFile(req.file,{allowAudio:true,audioOnly:true});await insertVoiceBriefing(tx,previous.id,req.user.id,voice.transcript,saved);}
    if (data.assignee_id !== previous.assignee_id) await notify([data.assignee_id], { type: 'task_assigned', title: 'Tarefa atribuída a você', body: data.title, resource: 'tasks', resource_id: previous.id });
    return db.prepare(BASE_QUERY + ' WHERE t.id=?').get(previous.id);
  }); } catch(error) {if(saved)await removeFile(saved);throw error;}
  // Old participants only receive an ID invalidation, never data they can no longer access.
  req.app.locals.broadcast?.({ type: 'task_removed', data: { id: task.id } }, [previous.assignee_id, previous.validator_id].filter(id => ![task.assignee_id, task.validator_id].includes(id)));
  await publish(req, 'task_updated', task);
  res.json(task);
});
const deleteTask = wrap(async (req, res) => {
  const files=await db.prepare(`SELECT f.* FROM task_comment_attachments f JOIN task_comments c ON c.id=f.comment_id WHERE c.task_id=?`).all(req.params.id);
  const task = await db.transaction(async () => {
    const current = await getAccessible(req.user, req.params.id);
    if(!hasPermission(req.user,PERMISSIONS.MANAGE_TASKS) && !(current.is_personal && current.assignee_id===req.user.id))fail(403,'Sem permissão para excluir esta tarefa.');
    await db.prepare('UPDATE documents SET related_task_id=NULL WHERE related_task_id=?').run(current.id);
    await db.prepare('UPDATE requests SET task_id=NULL WHERE task_id=?').run(current.id);
    await db.prepare("UPDATE notifications SET resource_id=NULL WHERE resource='tasks' AND resource_id=?").run(current.id);
    await db.prepare('DELETE FROM task_comments WHERE task_id=?').run(current.id);
    await db.prepare('DELETE FROM tasks WHERE id=?').run(current.id);
    return current;
  });
  for(const file of files)await removeFile(file);
  await publish(req, 'task_deleted', task);
  res.json({ message: 'Tarefa removida.' });
});
const executorCheckIn = wrap(async (req, res) => {
  const note = text(req.body.note, 'Nota do check-in', 12000) || '';
  const task = await db.transaction(async () => {
    const current = await getAccessible(req.user, req.params.id);
    if (current.assignee_id !== req.user.id && !hasPermission(req.user,PERMISSIONS.MANAGE_TASKS)) fail(403, 'Somente o executor, líder ou Admin Master pode concluir a execução.');
    if (!['pending', 'returned'].includes(current.status)) fail(409, 'Esta tarefa não está disponível para check-in.');
    if(current.is_personal){
      if(current.assignee_id!==req.user.id)fail(403,'Só o proprietário pode concluir sua tarefa pessoal.');
      const now=new Date().toISOString();
      await db.prepare(`UPDATE tasks SET status='approved',executor_checkin_at=?,executor_checkin_note=?,
        validator_checkin_at=NULL,validator_checkin_note=NULL,validator_decision='personal',completed_at=? WHERE id=?`)
        .run(now,note,now,current.id);
      await history(current.id,req.user,note||'Tarefa pessoal concluída.','checkin_exec');
      return db.prepare(BASE_QUERY+' WHERE t.id=?').get(current.id);
    }
    await db.prepare(`UPDATE tasks SET status='executor_done',executor_checkin_at=?,executor_checkin_note=?,
      validator_checkin_at=NULL,validator_checkin_note=NULL,validator_decision=NULL,completed_at=NULL WHERE id=?`).run(new Date().toISOString(), note, current.id);
    await history(current.id, req.user, note, 'checkin_exec');
    await notify([current.validator_id], { type: 'awaiting_approval', title: 'Tarefa aguardando aprovação', body: current.title, resource: 'tasks', resource_id: current.id });
    return db.prepare(BASE_QUERY + ' WHERE t.id=?').get(current.id);
  });
  await publish(req, 'checkin_executor', task);
  res.json(task);
});
const validatorCheckIn = wrap(async (req, res) => {
  const note = text(req.body.note, 'Nota da validação', 12000) || '';
  if (req.body.decision==='returned' && !note.trim()) fail(400,'Explique os ajustes solicitados ao devolver uma tarefa.');
  const decision = req.body.decision;
  if (!['approved', 'returned'].includes(decision)) fail(400, 'Escolha aprovar ou devolver.');
  const task = await db.transaction(async () => {
    const current = await getAccessible(req.user, req.params.id);
    if (current.validator_id !== req.user.id && !hasPermission(req.user,PERMISSIONS.MANAGE_TASKS)) fail(403, 'Somente o validador, líder ou Admin Master pode validar.');
    if(current.is_personal)fail(409,'Tarefas pessoais não passam por validação de terceiros.');
    if (current.status !== 'executor_done') fail(409, 'Aguarde o primeiro check-in do executor.');
    const now = new Date().toISOString();
    const waitingFinal=decision==='approved' && !!current.final_validator_id;
    const nextStatus=waitingFinal?'final_review':decision;
    await db.prepare(`UPDATE tasks SET status=?,validator_checkin_at=?,validator_checkin_note=?,validator_decision=?,
      return_count=return_count+?,completed_at=? WHERE id=?`).run(nextStatus, now, note, decision, decision === 'returned' ? 1 : 0,decision==='approved'&&!waitingFinal?now:null,current.id);
    await history(current.id, req.user, note, decision === 'approved' ? (waitingFinal?'checkin_val_pending_final':'checkin_val_ok') : 'checkin_val_return');
    const recipients=waitingFinal?[current.final_validator_id]:[current.assignee_id];
    await notify(recipients, { type:waitingFinal?'task_final_review':decision === 'approved'?'task_approved':'task_returned', title:waitingFinal?'Tarefa aguardando validação do Gestor':decision==='approved'?'Tarefa aprovada':'Tarefa devolvida para ajustes', body:current.title,resource:'tasks',resource_id:current.id });
    return db.prepare(BASE_QUERY + ' WHERE t.id=?').get(current.id);
  });
  await publish(req, 'checkin_validator', task);
  res.json(task);
});
const finalCheckIn = wrap(async(req,res)=>{
  const decision=req.body?.decision;
  if(!['approved','returned'].includes(decision))fail(400,'Escolha aprovar ou devolver.');
  const note=text(req.body?.note,'Nota de validação final',12000)||'';
  if(decision==='returned'&&!note.trim())fail(400,'Explique os ajustes necessários para devolver.');
  const task=await db.transaction(async()=>{
    const current=await getAccessible(req.user,req.params.id);
    if(current.final_validator_id!==req.user.id)fail(403,'Somente o Gestor ou Admin final designado pode concluir esta validação.');
    if(current.status!=='final_review')fail(409,'A tarefa ainda não chegou à validação final.');
    const now=new Date().toISOString();
    await db.prepare(`UPDATE tasks SET status=?,completed_at=?,return_count=return_count+? WHERE id=?`)
      .run(decision,decision==='approved'?now:null,decision==='returned'?1:0,current.id);
    await history(current.id,req.user,note||(decision==='approved'?'Aprovação final concluída.':''),decision==='approved'?'checkin_final_ok':'checkin_final_return');
    await notify([current.assignee_id,current.validator_id],{type:decision==='approved'?'task_approved':'task_returned',title:decision==='approved'?'Tarefa aprovada em última instância':'Tarefa devolvida na validação final',body:current.title,resource:'tasks',resource_id:current.id});
    return db.prepare(BASE_QUERY+' WHERE t.id=?').get(current.id);
  });
  await publish(req,'checkin_final',task);
  res.json(task);
});
const uploadCommentAttachment = wrap(async(req,res)=>{
  const task=await getAccessible(req.user,req.params.id);
  if(!req.file)fail(400,'Selecione um arquivo para anexar.');
  const note=text(req.body.note,'Descrição do anexo',12000)||'';
  const saved=await saveFile(req.file);
  const commentId=randomUUID(),attachmentId=randomUUID(),now=new Date().toISOString();
  try{
    await db.transaction(async tx=>{
      await tx.prepare('INSERT INTO task_comments(id,task_id,user_id,content,type,created_at) VALUES(?,?,?,?,?,?)')
        .run(commentId,task.id,req.user.id,note,'comment',now);
      await tx.prepare(`INSERT INTO task_comment_attachments(id,comment_id,file_name,file_path,file_type,file_size,created_at)
        VALUES(?,?,?,?,?,?,?)`).run(attachmentId,commentId,saved.file_name,saved.file_path,saved.file_type,saved.file_size,now);
    });
  }catch(error){await removeFile(saved);throw error;}
  await publish(req,'task_comment',task);
  res.status(201).json({id:attachmentId,comment_id:commentId,file_name:saved.file_name,file_type:saved.file_type,file_size:saved.file_size});
});
const downloadCommentAttachment=wrap(async(req,res)=>{
  await getAccessible(req.user,req.params.id);
  const attachment=await db.prepare(`SELECT f.* FROM task_comment_attachments f
    JOIN task_comments c ON c.id=f.comment_id WHERE c.task_id=? AND f.id=?`).get(req.params.id,req.params.attachmentId);
  if(!attachment)fail(404,'Anexo não encontrado.');
  await serveFile(res,attachment,attachment.file_type?.startsWith('audio/')===true);
});
const addComment = wrap(async (req, res) => {
  const content = text(req.body.content, 'Comentário', 12000, true);
  const task = await getAccessible(req.user, req.params.id);
  const id = randomUUID();
  await db.prepare('INSERT INTO task_comments(id,task_id,user_id,content,type,created_at) VALUES(?,?,?,?,?,?)').run(id, task.id, req.user.id, content, 'comment', new Date().toISOString());
  const comment = await db.prepare('SELECT tc.*,u.name AS author_name,u.avatar AS author_avatar FROM task_comments tc JOIN users u ON u.id=tc.user_id WHERE tc.id=?').get(id);
  await publish(req, 'task_comment', task);
  res.status(201).json(comment);
});
module.exports = { uploadCommentAttachment,downloadCommentAttachment,listTasks, getTaskStats, listPendingValidation, getTask, getActivity, createTask, updateTask, deleteTask, executorCheckIn, validatorCheckIn, finalCheckIn, addComment, scope, canRead, validateTask };

