'use strict';
const { randomUUID } = require('crypto');
const db = require('../database');
const { fail, text, choice } = require('../services/validation');
const { upload, saveFile, removeFile, serveFile, publicFile } = require('../services/files');
const { notify } = require('../services/notifications');
const { canReadTask } = require('../services/authorization');
const base = `SELECT d.*,s.name AS sender_name,s.avatar AS sender_avatar,r.name AS recipient_name,r.avatar AS recipient_avatar
  FROM documents d JOIN users s ON s.id=d.sender_id JOIN users r ON r.id=d.recipient_id`;
function signature(value, required = true) {
  if (!value && !required) return null;
  if (typeof value !== 'string' || value.length > 200000) fail('Assinatura inválida.');
  if (value.startsWith('typed:') && value.slice(6).trim().length >= 3 && value.length <= 160) return value;
  if (!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) fail('Desenhe sua assinatura ou informe seu nome completo.');
  const buffer = Buffer.from(value.split(',')[1], 'base64');
  if (buffer.length < 64 || buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') fail('Imagem de assinatura inválida.');
  return value;
}
async function authorized(id, userId, tx = db) {
  const doc = await tx.prepare(`${base} WHERE d.id=? AND (d.sender_id=? OR d.recipient_id=?)`).get(id, userId, userId);
  if (!doc) fail('Documento não encontrado.', 404);
  return doc;
}
async function log(tx, docId, userId, action, content) {
  await tx.prepare('INSERT INTO document_history(id,document_id,user_id,action,content,created_at) VALUES(?,?,?,?,?,?)')
    .run(randomUUID(), docId, userId, action, content, new Date().toISOString());
}
async function listDocuments(req, res) {
  const docs = await db.prepare(`${base} WHERE d.sender_id=? OR d.recipient_id=? ORDER BY d.created_at DESC`).all(req.user.id, req.user.id);
  res.json(docs.map(publicFile));
}
async function getDocument(req, res) {
  const doc = await authorized(req.params.id, req.user.id);
  const history = await db.prepare(`SELECT h.*,u.name AS author_name FROM document_history h JOIN users u ON u.id=h.user_id
    WHERE document_id=? ORDER BY h.created_at`).all(doc.id);
  res.json({ ...publicFile(doc), history });
}
async function createDocument(req, res) {
  const title = text(req.body.title, 'Título', 180, true);
  const description = text(req.body.description, 'Descrição', 8000);
  const recipient = text(req.body.recipient_id, 'Destinatário', 100, true);
  if (!await db.prepare("SELECT id FROM users WHERE id=? AND is_active=1 AND admission_status='active' AND deleted_at IS NULL AND role!='guest'").get(recipient)) fail('Destinatário indisponível.');
  if (recipient === req.user.id) fail('Escolha outro colaborador como destinatário.');
  const docType = choice(req.body.doc_type, ['general','contract','report','invoice','proposal','other','receipt','declaration','task_change','new_task'], 'Tipo de documento', 'general');
  const relatedTask = req.body.related_task_id || null;
  if (relatedTask) {
    const task = await db.prepare('SELECT * FROM tasks WHERE id=?').get(relatedTask);
    if (!task || !await canReadTask(db, req.user, task)) fail('Tarefa vinculada indisponível.');
  }
  const message = text(req.body.message, 'Mensagem', 5000);
  const senderSignature = signature(req.body.sender_signature, false);
  const file = await saveFile(req.file);
  const id = randomUUID();
  const now = new Date().toISOString();
  try {
    await db.transaction(async tx => {
      await tx.prepare(`INSERT INTO documents(id,title,description,file_name,file_path,file_size,file_type,sender_id,recipient_id,
        doc_type,related_task_id,message,sender_signed_at,sender_signature,status,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending_signature',?)`)
        .run(id,title,description,file.file_name,file.file_path,file.file_size,file.file_type,req.user.id,recipient,
          docType,relatedTask,message,senderSignature ? now : null,senderSignature,now);
      await log(tx, id, req.user.id, 'sent', 'Documento enviado para assinatura eletrônica simples.');
      if (senderSignature) await log(tx, id, req.user.id, 'signed', 'Remetente registrou a assinatura eletrônica simples.');
    });
  } catch (error) { await removeFile(file); throw error; }
  const doc = await authorized(id, req.user.id);
  await notify([recipient], { type:'document_pending', title:'Documento aguardando assinatura', body:title, resource:'documents',resource_id:id }, req.app);
  req.app.locals.broadcast?.({type:'document_sent',data:publicFile(doc)},[req.user.id,recipient]);
  res.status(201).json(publicFile(doc));
}
async function signDocument(req, res) {
  const value = signature(req.body.signature);
  await db.transaction(async tx => {
    const doc = await authorized(req.params.id, req.user.id, tx);
    if (doc.status !== 'pending_signature') fail('Este documento já foi finalizado.', 409);
    const prefix = doc.sender_id === req.user.id ? 'sender' : 'recipient';
    if (doc[`${prefix}_signed_at`]) fail('Sua assinatura já foi registrada.', 409);
    await tx.prepare(`UPDATE documents SET ${prefix}_signature=?,${prefix}_signed_at=? WHERE id=?`)
      .run(value,new Date().toISOString(),doc.id);
    await tx.prepare("UPDATE documents SET status='signed' WHERE id=? AND sender_signed_at IS NOT NULL AND recipient_signed_at IS NOT NULL").run(doc.id);
    await log(tx,doc.id,req.user.id,'signed','Assinatura eletrônica simples registrada pelo participante.');
  });
  const doc = await authorized(req.params.id,req.user.id);
  req.app.locals.broadcast?.({type:'document_signed',data:publicFile(doc)},[doc.sender_id,doc.recipient_id]);
  await notify([doc.sender_id,doc.recipient_id].filter(id=>id!==req.user.id),{type:'document_signed',title:'Assinatura registrada',body:doc.title,resource:'documents',resource_id:doc.id},req.app);
  res.json(publicFile(doc));
}
async function rejectDocument(req,res) {
  const reason = text(req.body.reason,'Motivo',2000) || 'Documento rejeitado pelo destinatário.';
  await db.transaction(async tx => {
    const doc = await authorized(req.params.id,req.user.id,tx);
    if (doc.recipient_id !== req.user.id) fail('Somente o destinatário pode rejeitar.',403);
    if (doc.status !== 'pending_signature' || doc.recipient_signed_at) fail('Este documento já foi finalizado por você.',409);
    await tx.prepare("UPDATE documents SET status='rejected' WHERE id=?").run(doc.id);
    await log(tx,doc.id,req.user.id,'rejected',reason);
  });
  const doc = await authorized(req.params.id,req.user.id);
  req.app.locals.broadcast?.({type:'document_rejected',data:publicFile(doc)},[doc.sender_id,doc.recipient_id]);
  await notify([doc.sender_id],{type:'document_rejected',title:'Documento rejeitado',body:doc.title,resource:'documents',resource_id:doc.id},req.app);
  res.json(publicFile(doc));
}
async function downloadDocument(req,res) {
  const doc = await authorized(req.params.id,req.user.id);
  await serveFile(res,doc,req.path.endsWith('/preview'));
}
module.exports = { listDocuments,getDocument,createDocument,signDocument,rejectDocument,downloadDocument,upload };
