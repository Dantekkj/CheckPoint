'use strict';
const { ensureExtension } = require('../services/extension-numbers');

// A criação inicial é restrita ao acesso local, apenas quando não há usuários.
// Não há campo de papel administrável pelo cliente. Outras contas são criadas
// por gestores autenticados na interface da equipe.
const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const db = require('../database');
const { recordAudit } = require('../services/audit');
const { encryptionReady, encryptSecret, decryptSecret } = require('../services/secret-box');
const { TOTP_PURPOSE } = require('../services/two-factor');

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function localSetupRequest(req) {
  const address = req.socket?.remoteAddress;
  const hostname = (req.headers.host || '').trim().toLowerCase().replace(/:\d+$/, '');
  // Host de acesso local E conexão loopback. Nunca confiar em X-Forwarded-For.
  return LOOPBACK_ADDRESSES.has(address) && LOOPBACK_HOSTS.has(hostname);
}

async function noUsers(connection = db) {
  const row = await connection.prepare('SELECT COUNT(*) AS total FROM users').get();
  return row.total === 0;
}

async function needsInitialSetup(req, res, next) {
  try {
    res.json({ needs_setup: localSetupRequest(req) && await noUsers() });
  } catch (error) { next(error); }
}

async function createFirstLeader(req, res, next) {
  if (!localSetupRequest(req)) {
    return res.status(403).json({ error: 'A primeira configuração só pode ser realizada no próprio computador do servidor.' });
  }
  try {
    const { name, email, password, position } = req.body || {};
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 120 ||
        typeof email !== 'string' || email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
        typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password, 'utf8') > 72 ||
        (position != null && (typeof position !== 'string' || position.trim().length > 120))) {
      return res.status(400).json({ error: 'Informe nome, e-mail válido, cargo opcional e senha de 8 a 72 bytes.' });
    }
    const userId = `u-${randomUUID()}`;
    const normalizedEmail = email.trim().toLowerCase();
    const hashedPassword = await bcrypt.hash(password, 12);
    let alreadyConfigured = false;
    await db.transaction(async tx => {
      // Checagem dentro da transação evita que duas requisições criem líderes simultaneamente.
      if (!(await noUsers(tx))) { alreadyConfigured = true; return; }
      await tx.prepare(`INSERT INTO users(id,name,email,password,role,position,is_active)
        VALUES(?,?,?,?,'leader',?,1)`).run(userId, name.trim(), normalizedEmail, hashedPassword, position?.trim() || null);
      await ensureExtension(tx,userId);
      await recordAudit(tx, { actorUserId: userId, action: 'workspace.initial_owner.created',
        targetType: 'user', targetId: userId, outcome: 'success',
        details: { local_browser_setup: true } });
    });
    if (alreadyConfigured) return res.status(409).json({ error: 'O workspace já possui uma conta. Entre com suas credenciais.' });
    res.status(201).json({ message: 'Workspace criado. Entre com sua conta de líder.', email: normalizedEmail });
  } catch (error) { next(error); }
}


async function eligibleFirstOwner(connection, userId) {
  const anyAdmin = await connection.prepare("SELECT 1 FROM users WHERE role='admin_master' LIMIT 1").get();
  if (anyAdmin) return false;
  const owner = await connection.prepare(`SELECT 1 FROM users u JOIN admin_audit_events a
    ON a.actor_user_id=u.id AND a.target_id=u.id
    WHERE u.id=? AND u.role='leader' AND u.is_active=1
      AND a.action='workspace.initial_owner.created' AND a.outcome='success' LIMIT 1`).get(userId);
  return !!owner;
}

async function firstOwnerAdminStatus(req, res, next) {
  try {
    const eligible = localSetupRequest(req) && await eligibleFirstOwner(db, req.user.id);
    res.json({ eligible, two_factor_ready: eligible && !!req.user.totp_enabled });
  } catch (error) { next(error); }
}

async function promoteFirstOwner(req, res, next) {
  if (!localSetupRequest(req)) {
    return res.status(403).json({ error: 'A ativação inicial de Admin Master requer acesso local.' });
  }
  try {
    const account = await db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
    if (!account || !await eligibleFirstOwner(db, account.id)) {
      return res.status(403).json({ error: 'Somente o responsável pela primeira configuração pode ativar o primeiro Admin Master.' });
    }
    if (req.body?.confirmation !== `PROMOVER ${account.email}`) {
      return res.status(400).json({ error: 'A frase de confirmação não corresponde à conta.' });
    }
    if (!account.totp_enabled || !(account.totp_secret_encrypted || account.totp_secret)) {
      return res.status(409).json({ error: 'Ative e confirme o 2FA antes de ativar Admin Master.' });
    }
    if (!encryptionReady()) {
      return res.status(503).json({ error: 'Chave mestra de segurança não configurada.' });
    }
    // Verifica o segredo armazenado antes da mutação.
    if (account.totp_secret_encrypted) decryptSecret(account.totp_secret_encrypted, TOTP_PURPOSE);
    let promoted = false;
    await db.transaction(async tx => {
      if (!await eligibleFirstOwner(tx, account.id)) return;
      if (!account.totp_secret_encrypted) {
        await tx.prepare('UPDATE users SET totp_secret_encrypted=?,totp_secret=NULL WHERE id=?')
          .run(encryptSecret(account.totp_secret, TOTP_PURPOSE), account.id);
      }
      await tx.prepare("UPDATE users SET role='admin_master' WHERE id=? AND is_active=1").run(account.id);
      await tx.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(account.id);
      await recordAudit(tx, { actorUserId: account.id, action: 'admin.bootstrap.first',
        targetType: 'user', targetId: account.id, outcome: 'success',
        details: { previous_role: 'leader', new_role: 'admin_master', local_browser_setup: true } });
      promoted = true;
    });
    if (!promoted) return res.status(409).json({ error: 'Um Admin Master já foi configurado.' });
    res.json({ message: 'Admin Master ativado. Entre novamente usando senha e 2FA.' });
  } catch (error) { next(error); }
}

module.exports = { localSetupRequest, noUsers, needsInitialSetup, createFirstLeader, eligibleFirstOwner, firstOwnerAdminStatus, promoteFirstOwner };
