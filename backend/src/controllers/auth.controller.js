'use strict';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const QRCode = require('qrcode');
const { randomUUID } = require('node:crypto');
const recentFactor = require('../services/recent-2fa');
const fs=require('node:fs/promises');
const path=require('node:path');
const multer=require('multer');
const { UPLOAD_DIR }=require('../config');
const db = require('../database');
const { getJwtSecret } = require('../config');
const { COOKIE, cookieOptions, authenticate } = require('../middlewares/auth.middleware');
const { isAdminMaster, ROLES } = require('../services/authorization');
const { recordAudit } = require('../services/audit');
const { encryptSecret, decryptSecret, encryptionReady } = require('../services/secret-box');
const {
  TOTP_PURPOSE,
  createTotpSecret,
  generateTotp,
  matchTotpStep,
  verifyTotp,
  buildOtpauth,
  verifySecondFactor,
  replaceRecoveryCodes,
} = require('../services/two-factor');

function normalizeStr(str) {
  return (str || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function findAccount(identifier) {
  if (typeof identifier !== 'string') return null;
  const raw = identifier.trim().toLowerCase();
  if (!raw) return null;
  let account = await db.prepare('SELECT * FROM users WHERE lower(email)=lower(?)').get(raw);
  if (account) return account;
  if (!raw.includes('@')) {
    account = await db.prepare('SELECT * FROM users WHERE lower(email)=lower(?)').get(raw + '@checkpoint');
    if (account) return account;
  }
  const normalizedInput = normalizeStr(raw.split('@')[0]);
  if (!normalizedInput) return null;
  const users = await db.prepare('SELECT * FROM users').all();
  const byFirstName = users.filter(user => normalizeStr(user.name.split(/\s+/)[0]) === normalizedInput);
  if (byFirstName.length === 1) return byFirstName[0];
  const byFullName = users.filter(user => normalizeStr(user.name) === normalizedInput);
  if (byFullName.length === 1) return byFullName[0];
  const byPrefix = users.filter(user => normalizeStr(user.name).startsWith(normalizedInput));
  return byPrefix.length === 1 ? byPrefix[0] : null;
}

function publicUser(account) {
  return {
    id: account.id,
    name: account.name,
    email: account.email,
    role: account.role,
    position: account.position,
    department: account.department,
    avatar: account.avatar,
    avatar_url: account.avatar_file ? '/api/auth/avatar' : null,
    must_change_password: !!account.must_change_password,
    totp_enabled: !!account.totp_enabled,
    force_2fa_setup: !!account.force_2fa_setup,
    admission_status: account.admission_status || 'active',
    auth_complete: false,
    second_factor_verified: false,
  };
}

async function requiresTwoFactor() { return true; }

async function createSession(connection, account, secondFactorAt = null) {
  const id = randomUUID();
  const now = new Date().toISOString();
  const policy=await connection.prepare('SELECT session_duration_hours FROM organization_policies WHERE id=1').get();
  const hours=[1,4,8].includes(policy?.session_duration_hours)?policy.session_duration_hours:8;
  const expiresAt = new Date(Date.now()+hours*60*60*1000).toISOString();
  await connection.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').run(now);
  await connection.prepare(`INSERT INTO auth_sessions
    (id,user_id,expires_at,authenticated_at,second_factor_at) VALUES(?,?,?,?,?)`)
    .run(id, account.id, expiresAt, now, secondFactorAt);
  return { id, now };
}

function signSession(account, sessionId) {
  return jwt.sign({ sid: sessionId }, getJwtSecret(), {
    subject: account.id,
    expiresIn: '8h',
    algorithm: 'HS256',
    issuer: 'checkpoint',
    audience: 'checkpoint-app',
  });
}

async function securityAudit(connection, userId, action, outcome, details = {}) {
  await recordAudit(connection, {
    actorUserId: userId,
    action,
    targetType: 'user_security',
    targetId: userId,
    outcome,
    details,
  });
}

async function login(req, res, next) {
  try {
    const { email, password, totp_code, recovery_code } = req.body || {};
    if (typeof email !== 'string' || email.length > 254 || typeof password !== 'string' || password.length > 256) {
      return res.status(400).json({ error: 'Informe um usuário e uma senha válidos.' });
    }
    const account = await findAccount(email);
    const valid = account && await bcrypt.compare(password, account.password);
    if (!valid) return res.status(401).json({ error: 'Usuário ou senha inválidos.' });
    if (account.admission_status === 'pending') return res.status(403).json({ code: 'ACCESS_PENDING', error: 'Sua solicitação de acesso está aguardando aprovação.' });
    if (!account.is_active || account.admission_status !== 'active') return res.status(403).json({ code: 'ACCESS_DENIED', error: 'Conta sem acesso autorizado.' });

    // Credential authentication creates only a restricted session. 2FA is a
    // separate server-side step; the password is never requested a second time.
    const hasSecret = !!(account.totp_secret_encrypted || account.totp_secret);
    if (!account.totp_enabled || !hasSecret || account.force_2fa_setup) {
      await db.prepare(`UPDATE users SET force_2fa_setup=1,
        force_2fa_reason=COALESCE(force_2fa_reason,'required') WHERE id=?`).run(account.id);
      account.force_2fa_setup = 1;
    }
    const trust = account.totp_enabled && hasSecret && !account.force_2fa_setup
      ? await recentFactor.recent(req,account.id) : null;
    const session = await db.transaction(tx => createSession(tx, account, trust?.verified_at || null));
    const signedToken = signSession(account, session.id);
    // O mesmo serializador das sessões normais inclui todas as capacidades do
    // Admin TI/Comercial. Sem isso, um login com 2FA confiável perde os menus
    // administrativos, enquanto um login com TOTP completo funciona.
    const identity = await authenticate({ headers: { authorization: `Bearer ${signedToken}` } });
    if (!identity) throw new Error('Não foi possível concluir a sessão de acesso.');
    res.cookie(COOKIE, signedToken, cookieOptions).json({
      require_2fa: !!account.totp_enabled && !!hasSecret && !account.force_2fa_setup && !trust,
      user: identity.user,
      message: account.totp_enabled && hasSecret ? 'Digite o código do seu autenticador.' : 'Configure seu autenticador para continuar.',
    });
  } catch (error) { next(error); }
}

// 2FA completion: accessible only from a password-verified, still partial session.
async function completeLogin2FA(req,res,next) {
  try {
    if (req.authSession?.secondFactorAt) return res.status(409).json({error:'A segunda etapa já foi concluída nesta sessão.'});
    const { totp_code, recovery_code } = req.body || {};
    const account = await db.prepare("SELECT * FROM users WHERE id=? AND is_active=1 AND admission_status='active'").get(req.user.id);
    if (!account?.totp_enabled || account.force_2fa_setup) return res.status(409).json({error:'Configure seu autenticador antes de prosseguir.'});
    if (!totp_code && !recovery_code) return res.status(400).json({error:'Informe o código do autenticador ou um código de recuperação.'});
    const verified = await db.transaction(async tx => {
      const factor = await verifySecondFactor(tx,account,{totpCode:String(totp_code||'').trim(),recoveryCode:recovery_code});
      if (!factor.ok) return false;
      const now = new Date().toISOString();
      await tx.prepare('UPDATE auth_sessions SET second_factor_at=?,authenticated_at=? WHERE id=? AND user_id=? AND second_factor_at IS NULL')
        .run(now,now,req.sessionId,account.id);
      if (factor.method === 'recovery') await securityAudit(tx,account.id,'security.2fa.recovery.login','success',{method:'recovery'});
      return true;
    });
    if (!verified) return res.status(401).json({error:'Código inválido, expirado ou já utilizado.'});
    const session=await authenticate(req);
    if (!session) return res.status(401).json({error:'A sessão expirou. Entre novamente.'});
    await recentFactor.grant(req,res,account.id);
    res.json({user:session.user, recent_2fa_minutes:25});
  }catch(error){next(error);}
}

function getMe(req, res) {
  res.json({ user: req.user });
}

async function logout(req, res, next) {
  try {
    await db.prepare('DELETE FROM auth_sessions WHERE id=?').run(req.sessionId);
    // O logout normal preserva apenas a confiança breve de 25 minutos no navegador.
    // Password must still be entered at the next login.
    res.clearCookie(COOKIE, { ...cookieOptions, maxAge: undefined }).json({ message: 'Sessão encerrada.' });
  } catch (error) { next(error); }
}
async function logoutEverywhere(req,res,next){
  try{
    await db.transaction(async tx=>{
      await tx.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(req.user.id);
      await recentFactor.revokeUser(tx,req.user.id);
    });
    recentFactor.clear(res,req.user.id);
    res.clearCookie(COOKIE,{...cookieOptions,maxAge:undefined}).json({message:'Todas as sessões e a tolerância de 2FA foram revogadas.'});
  }catch(e){next(e);}
}

async function changePassword(req, res, next) {
  try {
    const { current_password, new_password } = req.body || {};
    if (typeof current_password !== 'string' || typeof new_password !== 'string') return res.status(400).json({ error: 'Informe a senha atual e a nova senha.' });
    if (new_password.length < 8 || Buffer.byteLength(new_password) > 72) return res.status(400).json({ error: 'A nova senha deve ter pelo menos 8 caracteres e até 72 bytes.' });
    if (current_password === new_password) return res.status(400).json({ error: 'A nova senha deve ser diferente da senha atual.' });
    const account = await db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
    if (!account || !await bcrypt.compare(current_password, account.password)) return res.status(401).json({ error: 'Senha atual incorreta.' });
    const hash = await bcrypt.hash(new_password, 12);
    // No PRIMEIRO acesso, a troca obrigatória de senha vem logo depois de
    // vincular/verificar o TOTP. Invalida-se o token anterior e emite-se um novo
    // apenas para este navegador, desde que o 2FA tenha sido provado há pouco.
    // Nas trocas de senha comuns, a confiança continua integralmente revogada.
    const verifiedAt = Date.parse(req.authSession?.secondFactorAt || '');
    const freshFirstAccess = !!account.must_change_password && Number.isFinite(verifiedAt) &&
      Date.now()-verifiedAt >= 0 && Date.now()-verifiedAt <= 10 * 60 * 1000;
    await db.transaction(async tx => {
      await tx.prepare('UPDATE users SET password=?,must_change_password=0 WHERE id=?').run(hash, req.user.id);
      await tx.prepare('DELETE FROM auth_sessions WHERE user_id=? AND id!=?').run(req.user.id, req.sessionId);
      await recentFactor.revokeUser(tx,req.user.id);
    });
    if (freshFirstAccess) await recentFactor.grant(req,res,req.user.id);
    else recentFactor.clear(res,req.user.id);
    res.json({ message: 'Senha alterada com sucesso.' });
  } catch (error) { next(error); }
}

async function reauthenticate(req, res, next) {
  try {
    const { password, totp_code, recovery_code } = req.body || {};
    if (typeof password !== 'string' || password.length > 256) return res.status(400).json({ error: 'Informe sua senha atual.' });
    const account = await db.prepare('SELECT * FROM users WHERE id=? AND is_active=1').get(req.user.id);
    if (!account || !await bcrypt.compare(password, account.password)) return res.status(401).json({ error: 'Não foi possível confirmar sua identidade.' });
    let factor = null;
    const now = new Date().toISOString();
    if (account.totp_enabled) {
      factor = await db.transaction(async tx => {
        const result = await verifySecondFactor(tx, account, { totpCode: String(totp_code || '').trim(), recoveryCode: recovery_code });
        if (!result.ok) return null;
        await tx.prepare('UPDATE auth_sessions SET authenticated_at=?,second_factor_at=? WHERE id=? AND user_id=?')
          .run(now, now, req.sessionId, req.user.id);
        if (result.method === 'recovery') await securityAudit(tx, account.id, 'security.2fa.recovery.step_up', 'success', { method: 'recovery' });
        return result;
      });
      if (!factor) return res.status(401).json({ error: 'Não foi possível confirmar sua identidade.' });
    } else {
      if (isAdminMaster(account) && !(req.user.force_2fa_setup && !req.authSession?.authComplete))
        return res.status(403).json({ code: 'ADMIN_2FA_REQUIRED', error: 'Admin Master precisa usar autenticação em duas etapas.' });
      await db.prepare('UPDATE auth_sessions SET authenticated_at=?,second_factor_at=NULL WHERE id=? AND user_id=?')
        .run(now, req.sessionId, req.user.id);
    }
    res.json({ message: 'Identidade confirmada.', authenticated_at: now, second_factor: factor?.method || null });
  } catch (error) { next(error); }
}

async function twoFactorStatus(req, res, next) {
  try {
    const account = await db.prepare(`SELECT id,role,totp_enabled,totp_configured_at,force_2fa_setup
      FROM users WHERE id=?`).get(req.user.id);
    const remaining = account.totp_enabled ? await db.prepare(`SELECT COUNT(*) AS count FROM totp_recovery_codes
      WHERE user_id=? AND used_at IS NULL`).get(account.id) : { count: 0 };
    res.json({
      enabled: !!account.totp_enabled,
      configured_at: account.totp_configured_at || null,
      recovery_codes_remaining: remaining.count,
      required: await requiresTwoFactor(account),
      setup_required: !!account.force_2fa_setup,
      encryption_ready: encryptionReady(),
    });
  } catch (error) { next(error); }
}

async function setup2FA(req, res, next) {
  try {
    // An already configured TOTP must never be overwritten by another setup call.
    if (req.user.totp_enabled) return res.status(409).json({ error: 'O 2FA já está ativo. Para trocar de celular, solicite a redefinição a um administrador autorizado.' });
    if (!encryptionReady()) return res.status(503).json({ error: 'A proteção de segredos do servidor ainda não foi configurada.' });

    // Mobile browsers may suspend/reload when the user opens an authenticator.
    // Reuse the pending challenge within this authenticated session instead of
    // changing the secret (and invalidating the QR/manual key) on every reload.
    // The transaction also makes simultaneous React StrictMode calls idempotent.
    const now = new Date();
    const nowIso = now.toISOString();
    const challenge = await db.transaction(async tx => {
      await tx.prepare('DELETE FROM totp_setup_challenges WHERE expires_at<=?').run(nowIso);
      const pending = await tx.prepare(`SELECT id,secret_encrypted,attempts,expires_at
        FROM totp_setup_challenges WHERE user_id=? AND session_id=?`).get(req.user.id, req.sessionId);
      if (pending) {
        if (pending.attempts >= 8) return { rateLimited: true };
        return pending;
      }

      const secret = createTotpSecret();
      const pendingId = randomUUID();
      const expiresAt = new Date(now.getTime() + 20 * 60 * 1000).toISOString();
      const encrypted = encryptSecret(secret, TOTP_PURPOSE);
      await tx.prepare(`INSERT INTO totp_setup_challenges
        (id,user_id,session_id,secret_encrypted,attempts,expires_at,created_at)
        VALUES(?,?,?,?,0,?,?)`).run(pendingId, req.user.id, req.sessionId, encrypted, expiresAt, nowIso);
      await securityAudit(tx, req.user.id, 'security.2fa.setup.started', 'success');
      return { id: pendingId, secret_encrypted: encrypted, attempts: 0, expires_at: expiresAt };
    });
    if (challenge.rateLimited) return res.status(429).json({ error: 'Muitas tentativas de código. Aguarde a expiração desta configuração e inicie novamente.' });
    const secret = decryptSecret(challenge.secret_encrypted, TOTP_PURPOSE);
    const otpauth = buildOtpauth(secret, req.user.email);
    const qrDataUrl = await QRCode.toDataURL(otpauth, { errorCorrectionLevel: 'M', margin: 1, width: 240, type: 'image/png' });
    res.set('Cache-Control', 'no-store');
    res.json({ challenge_id: challenge.id, qr_data_url: qrDataUrl, manual_key: secret, otpauth, expires_at: challenge.expires_at });
  } catch (error) { next(error); }
}

async function verify2FA(req, res, next) {
  try {
    const { challenge_id, code } = req.body || {};
    if (typeof challenge_id !== 'string' || !/^\d{6}$/.test(String(code || '').trim())) return res.status(400).json({ error: 'Informe o desafio e o código de 6 dígitos.' });
    const result = await db.transaction(async tx => {
      const challenge = await tx.prepare(`SELECT * FROM totp_setup_challenges
        WHERE id=? AND user_id=? AND session_id=?`).get(challenge_id, req.user.id, req.sessionId);
      if (!challenge || challenge.expires_at <= new Date().toISOString()) {
        if (challenge) await tx.prepare('DELETE FROM totp_setup_challenges WHERE id=?').run(challenge.id);
        return { status: 410, error: 'A configuração expirou. Inicie novamente.' };
      }
      if (challenge.attempts >= 8) return { status: 429, error: 'Muitas tentativas. Inicie uma nova configuração.' };
      const secret = decryptSecret(challenge.secret_encrypted, TOTP_PURPOSE);
      const step = matchTotpStep(secret, String(code).trim());
      if (step === null) {
        await tx.prepare('UPDATE totp_setup_challenges SET attempts=attempts+1 WHERE id=?').run(challenge.id);
        return { status: 400, error: 'Código incorreto ou expirado.' };
      }
      const configuredAt = new Date().toISOString();
      await tx.prepare(`UPDATE users SET totp_secret_encrypted=?,totp_secret=NULL,totp_enabled=1,
        totp_configured_at=?,totp_last_used_step=?,force_2fa_setup=0,force_2fa_reason=NULL WHERE id=?`)
        .run(challenge.secret_encrypted, configuredAt, step, req.user.id);
      const recoveryCodes = await replaceRecoveryCodes(tx, req.user.id);
      await tx.prepare('DELETE FROM totp_setup_challenges WHERE user_id=?').run(req.user.id);
      await tx.prepare('UPDATE auth_sessions SET authenticated_at=?,second_factor_at=? WHERE id=? AND user_id=?')
        .run(configuredAt, configuredAt, req.sessionId, req.user.id);
      await securityAudit(tx, req.user.id, 'security.2fa.activated', 'success');
      return { status: 200, configuredAt, recoveryCodes };
    });
    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    await recentFactor.grant(req,res,req.user.id);
    res.json({
      message: 'Autenticação em duas etapas ativada.',
      totp_enabled: true,
      configured_at: result.configuredAt,
      recovery_codes: result.recoveryCodes,
      recovery_codes_notice: 'Guarde estes códigos agora. Eles não serão exibidos novamente.',
    });
  } catch (error) { next(error); }
}

async function regenerateRecoveryCodes(req, res, next) {
  try {
    const account = await db.prepare('SELECT totp_enabled FROM users WHERE id=?').get(req.user.id);
    if (!account?.totp_enabled) return res.status(409).json({ error: 'Ative o 2FA antes de gerar códigos de recuperação.' });
    const codes = await db.transaction(async tx => {
      const generated = await replaceRecoveryCodes(tx, req.user.id);
      await securityAudit(tx, req.user.id, 'security.2fa.recovery.regenerated', 'success');
      return generated;
    });
    res.json({ recovery_codes: codes, recovery_codes_notice: 'Os códigos anteriores foram invalidados. Guarde estes códigos agora.' });
  } catch (error) { next(error); }
}

async function disable2FA(req, res) {
  return res.status(403).json({ code: 'TWO_FACTOR_REQUIRED', error: 'O 2FA é obrigatório para todas as contas. Solicite redefinição a um administrador autorizado.' });
}


const avatarFolder=path.join(UPLOAD_DIR,'avatars');
const avatarUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:1024*1024,files:1}}).single('avatar');
function uploadAvatarFile(req,res,next){
  avatarUpload(req,res,error=>error?res.status(error.code==='LIMIT_FILE_SIZE'?413:400).json({error:'Imagem inválida ou acima de 1 MB.'}):next());
}
function imageFormat(buffer){
  if(!Buffer.isBuffer(buffer))return null;
  if(buffer.length>=8 && buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return {ext:'png',type:'image/png'};
  if(buffer.length>=3 && buffer[0]===255 && buffer[1]===216 && buffer[2]===255)return {ext:'jpg',type:'image/jpeg'};
  if(buffer.length>=12 && buffer.toString('ascii',0,4)==='RIFF' && buffer.toString('ascii',8,12)==='WEBP')return {ext:'webp',type:'image/webp'};
  return null;
}
async function updateProfile(req,res,next){
  try{
    const {name}=req.body||{};
    if(typeof name!=='string'||!name.trim()||name.trim().length>120)return res.status(400).json({error:'Informe um nome válido (até 120 caracteres).'});
    await db.prepare('UPDATE users SET name=? WHERE id=?').run(name.trim(),req.user.id);
    res.json({name:name.trim()});
  }catch(e){next(e);}
}
async function uploadAvatar(req,res,next){
  try{
    const file=req.file;
    const format=file&&imageFormat(file.buffer);
    if(!format||file.mimetype!==format.type)return res.status(415).json({error:'Utilize uma imagem PNG, JPEG ou WebP válida de até 1 MB.'});
    await fs.mkdir(avatarFolder,{recursive:true});
    const filename=`avatar-${randomUUID()}.${format.ext}`;
    const target=path.join(avatarFolder,filename);
    await fs.writeFile(target,file.buffer,{flag:'wx',mode:0o600});
    try{
      const existing=await db.prepare('SELECT avatar_file FROM users WHERE id=?').get(req.user.id);
      await db.prepare('UPDATE users SET avatar_file=? WHERE id=?').run(filename,req.user.id);
      if(existing?.avatar_file&&/^avatar-[a-f0-9-]{36}\.(png|jpg|webp)$/.test(existing.avatar_file))
        await fs.unlink(path.join(avatarFolder,existing.avatar_file)).catch(()=>{});
    }catch(error){await fs.unlink(target).catch(()=>{});throw error;}
    res.set('Cache-Control','no-store').json({avatar_url:'/api/auth/avatar?updated='+Date.now()});
  }catch(e){next(e);}
}
async function getAvatar(req,res,next){
  try{
    const row=await db.prepare('SELECT avatar_file FROM users WHERE id=?').get(req.user.id);
    const file=row?.avatar_file;
    if(!file||!/^avatar-[a-f0-9-]{36}\.(png|jpg|webp)$/.test(file))return res.status(404).json({error:'Foto não encontrada.'});
    const types={png:'image/png',jpg:'image/jpeg',webp:'image/webp'};
    res.set('Cache-Control','private,no-store').type(types[file.split('.').at(-1)]).sendFile(path.join(avatarFolder,file),error=>{if(error&&!res.headersSent)next(error);});
  }catch(e){next(e);}
}

module.exports = {
  login,
  completeLogin2FA,
  updateProfile,uploadAvatarFile,uploadAvatar,getAvatar,
  getMe,
  logout,
  logoutEverywhere,
  changePassword,
  reauthenticate,
  twoFactorStatus,
  setup2FA,
  verify2FA,
  regenerateRecoveryCodes,
  disable2FA,
  findAccount,
  generateTotp,
  verifyTotp,
  matchTotpStep,
};
