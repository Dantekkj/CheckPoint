'use strict';

const { randomBytes, randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const db = require('../database');
const { recordAudit } = require('./audit');
const { ensureExtension } = require('./extension-numbers');

// Called only by the local one-command setup. The password is never stored in
// source, .env, any HTTP response or a file; it is printed once to the local console.
async function provisionOwner(connection = db, { emit = console.log } = {}) {
  const existing = await connection.prepare("SELECT id FROM users WHERE role='admin_master' LIMIT 1").get();
  if (existing) return { created: false };
  // Never invent another Master on a database that already contains users.
  const accounts = await connection.prepare('SELECT COUNT(*) AS total FROM users').get();
  if (accounts.total > 0) {
    throw new Error('Este banco tem contas, mas não possui Admin Master. Nenhuma senha nova foi criada. Restaure um backup ou investigue a auditoria.');
  }
  const conflict = await connection.prepare('SELECT id FROM users WHERE lower(email)=? LIMIT 1').get('admin@checkpoint.com');
  if (conflict) throw new Error('admin@checkpoint.com já pertence a outra conta. Resolva o conflito de propriedade sem sobrescrever o usuário existente.');
  const password = randomBytes(30).toString('base64url');
  const hash = await bcrypt.hash(password, 12);
  const id = `owner-${randomUUID()}`;
  let created = false;
  await connection.transaction(async tx => {
    if (await tx.prepare("SELECT 1 FROM users WHERE role='admin_master' LIMIT 1").get()) return;
    await tx.prepare(`INSERT INTO users
      (id,name,email,password,role,position,is_active,must_change_password,force_2fa_setup,
       force_2fa_reason,admission_status,admission_reviewed_at)
      VALUES(?,?,?,?,'admin_master','Proprietário',1,1,1,'required','active',?)`)
      .run(id,'Administrador Principal','admin@checkpoint.com',hash,new Date().toISOString());
    await ensureExtension(tx,id);
    await recordAudit(tx,{actorUserId:id,action:'owner.provisioned',targetType:'user',targetId:id,
      outcome:'success',details:{initial_password_must_change:true}});
    created = true;
  });
  if (created) {
    emit('\n[CheckPoint] ADMIN MASTER INICIAL - GUARDE ESTA SENHA AGORA (exibida uma única vez)');
    emit('[CheckPoint] E-mail: admin@checkpoint.com');
    emit(`[CheckPoint] Senha temporária: ${password}`);
    emit('[CheckPoint] Troca de senha e 2FA obrigatórios antes de acessar a Dashboard.\n');
  }
  return { created };
}
module.exports = { provisionOwner };
