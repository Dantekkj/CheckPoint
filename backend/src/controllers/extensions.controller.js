'use strict';
const db = require('../database');
const { randomUUID } = require('crypto');
const { ensureExtension } = require('../services/extension-numbers');
const { fail, text } = require('../services/validation');
const { notify } = require('../services/notifications');
const { saveFile, removeFile, serveFile } = require('../services/files');
const messageQuery = `SELECT m.*,u.name AS from_name,u.avatar AS from_avatar FROM extension_messages m JOIN users u ON u.id=m.from_user_id`;
function publicMessage(message) {
  if (!message) return message;
  const { audio_file_path, ...safe } = message;
  return safe;
}

async function listExtensions(req,res) {
  const rows = await db.prepare(`SELECT e.*,u.name,u.avatar,u.role,u.position FROM extensions e
    JOIN users u ON e.user_id=u.id WHERE u.is_active=1 AND u.admission_status='active' AND u.deleted_at IS NULL AND u.role!='guest' ORDER BY e.extension_number ASC`).all();
  res.json(rows);
}
async function assignExtension(req,res) {
  const result = await db.transaction(async tx => {
    const existing = await tx.prepare('SELECT * FROM extensions WHERE user_id=? ORDER BY created_at LIMIT 1').get(req.user.id);
    if (existing) return { existing:true, extension:existing };
    const extension = await ensureExtension(tx, req.user.id);
    return { existing:false, extension };
  });
  res.status(result.existing ? 200 : 201).json(result.extension);
}
async function listConversations(req,res) {
  const userId = req.user.id;
  const rows = await db.prepare(`SELECT CASE WHEN from_user_id=? THEN to_user_id ELSE from_user_id END AS partner_id,
    MAX(created_at) AS last_at,SUM(CASE WHEN to_user_id=? AND is_read=0 THEN 1 ELSE 0 END) AS unread_count
    FROM extension_messages WHERE from_user_id=? OR to_user_id=? GROUP BY partner_id ORDER BY last_at DESC`).all(userId,userId,userId,userId);
  const conversations = [];
  for (const row of rows) {
    const partner = await db.prepare(`SELECT u.id,u.name,u.avatar,u.is_active,e.extension_number FROM users u
      LEFT JOIN extensions e ON e.user_id=u.id WHERE u.id=? LIMIT 1`).get(row.partner_id);
    const lastMessage = await db.prepare(`SELECT content,from_user_id,message_type FROM extension_messages
      WHERE (from_user_id=? AND to_user_id=?) OR (from_user_id=? AND to_user_id=?) ORDER BY created_at DESC,rowid DESC LIMIT 1`)
      .get(userId,row.partner_id,row.partner_id,userId);
    conversations.push({ ...row,partner,last_message:lastMessage });
  }
  res.json(conversations);
}
async function getMessages(req,res) {
  const partnerId = text(req.params.partnerId,'Contato',100,true);
  const messages = await db.transaction(async tx => {
    await tx.prepare('UPDATE extension_messages SET is_read=1 WHERE to_user_id=? AND from_user_id=? AND is_read=0').run(req.user.id,partnerId);
    return tx.prepare(`${messageQuery} WHERE (m.from_user_id=? AND m.to_user_id=?) OR (m.from_user_id=? AND m.to_user_id=?)
      ORDER BY m.created_at ASC,m.rowid ASC`).all(req.user.id,partnerId,partnerId,req.user.id);
  });
  res.json(messages.map(publicMessage));
}
async function sendMessage(req,res) {
  const toUserId = text(req.body.to_user_id,'Destinatário',100,true);
  const content = text(req.body.content,'Mensagem',5000,true);
  if (toUserId === req.user.id) fail('Escolha outro colaborador como destinatário.');
  const active = await db.prepare("SELECT id FROM users WHERE id=? AND is_active=1 AND admission_status='active' AND deleted_at IS NULL AND role!='guest'").get(toUserId);
  if (!active) fail('Destinatário indisponível.');
  const from = await db.prepare('SELECT extension_number FROM extensions WHERE user_id=? ORDER BY created_at LIMIT 1').get(req.user.id);
  const to = await db.prepare('SELECT extension_number FROM extensions WHERE user_id=? ORDER BY created_at LIMIT 1').get(toUserId);
  if (!from || !to) fail('Remetente e destinatário precisam de um ramal atribuído.');
  const id = randomUUID();
  await db.prepare(`INSERT INTO extension_messages(id,from_ext,to_ext,from_user_id,to_user_id,content,created_at) VALUES(?,?,?,?,?,?,?)`)
    .run(id,from.extension_number,to.extension_number,req.user.id,toUserId,content,new Date().toISOString());
  const message = await db.prepare(`${messageQuery} WHERE m.id=?`).get(id);
  req.app.locals.broadcast?.({type:'new_extension_message',data:publicMessage(message)},[req.user.id,toUserId]);
  await notify([toUserId],{type:'message_received',title:'Nova mensagem',body:message.from_name,resource:'messages',resource_id:req.user.id},req.app);
  res.status(201).json(publicMessage(message));
}

async function sendAudio(req, res) {
  const toUserId = text(req.body.to_user_id, 'Destinatário', 100, true);
  if (toUserId === req.user.id) fail('Escolha outro colaborador como destinatário.');
  const recipient = await db.prepare("SELECT id FROM users WHERE id=? AND is_active=1 AND admission_status='active' AND deleted_at IS NULL AND role!='guest'").get(toUserId);
  if (!recipient) fail('Destinatário indisponível.');
  const from = await db.prepare('SELECT extension_number FROM extensions WHERE user_id=? LIMIT 1').get(req.user.id);
  const to = await db.prepare('SELECT extension_number FROM extensions WHERE user_id=? LIMIT 1').get(toUserId);
  if (!from || !to) fail('Remetente e destinatário precisam de um ramal atribuído.');
  const file = await saveFile(req.file, { allowAudio: true, audioOnly: true });
  const id = randomUUID();
  try {
    await db.prepare(`INSERT INTO extension_messages
      (id,from_ext,to_ext,from_user_id,to_user_id,content,message_type,audio_file_name,audio_file_path,audio_file_type,audio_file_size,created_at)
      VALUES(?,?,?,?,?,'[Mensagem de voz]','audio',?,?,?,?,?)`)
      .run(id, from.extension_number, to.extension_number, req.user.id, toUserId,
        file.file_name, file.file_path, file.file_type, file.file_size, new Date().toISOString());
  } catch (error) { await removeFile(file); throw error; }
  const message = await db.prepare(`${messageQuery} WHERE m.id=?`).get(id);
  req.app.locals.broadcast?.({ type: 'new_extension_message', data: publicMessage(message) }, [req.user.id, toUserId]);
  await notify([toUserId], { type: 'message_received', title: 'Mensagem de voz recebida', body: message.from_name, resource: 'messages', resource_id: req.user.id }, req.app);
  res.status(201).json(publicMessage(message));
}

async function getAudio(req, res) {
  const id = text(req.params.id, 'Mensagem', 100, true);
  const row = await db.prepare('SELECT * FROM extension_messages WHERE id=? AND (from_user_id=? OR to_user_id=?)')
    .get(id, req.user.id, req.user.id);
  if (!row || row.message_type !== 'audio' || !row.audio_file_path) fail('Áudio não encontrado.', 404);
  return serveFile(res, { file_path: row.audio_file_path, file_name: row.audio_file_name, file_type: row.audio_file_type }, true);
}

async function getUnreadCount(req,res) {
  res.json(await db.prepare('SELECT COUNT(*) AS count FROM extension_messages WHERE to_user_id=? AND is_read=0').get(req.user.id));
}
async function ownMessage(id,userId) {
  const message = await db.prepare('SELECT * FROM extension_messages WHERE id=? AND from_user_id=?').get(id,userId);
  if (!message) fail('Mensagem não encontrada ou sem permissão.',404);
  return message;
}
async function deleteMessage(req,res) {
  const message = await ownMessage(req.params.id,req.user.id);
  await db.prepare('DELETE FROM extension_messages WHERE id=? AND from_user_id=?').run(message.id,req.user.id);
  if (message.audio_file_path) await removeFile({ file_path: message.audio_file_path });
  req.app.locals.broadcast?.({type:'extension_message_deleted',data:{id:message.id,from_user_id:message.from_user_id,to_user_id:message.to_user_id}},[message.from_user_id,message.to_user_id]);
  res.json({success:true});
}
async function editMessage(req,res) {
  const content = text(req.body.content,'Mensagem',5000,true);
  const message = await ownMessage(req.params.id,req.user.id);
  if (message.message_type === 'audio') fail('Mensagens de voz não podem ser editadas. Exclua e grave outra.');
  await db.prepare('UPDATE extension_messages SET content=?,edited_at=? WHERE id=? AND from_user_id=?')
    .run(content,new Date().toISOString(),message.id,req.user.id);
  const updated = await db.prepare(`${messageQuery} WHERE m.id=?`).get(message.id);
  req.app.locals.broadcast?.({type:'extension_message_edited',data:publicMessage(updated)},[message.from_user_id,message.to_user_id]);
  res.json(publicMessage(updated));
}
module.exports = {listExtensions,assignExtension,listConversations,getMessages,sendMessage,sendAudio,getAudio,getUnreadCount,deleteMessage,editMessage};
