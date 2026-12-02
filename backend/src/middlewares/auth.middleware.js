'use strict';

const jwt = require('jsonwebtoken');
const db = require('../database');
const { getJwtSecret, production } = require('../config');
const { hasPermission, isAdminMaster, roleOf } = require('../services/authorization');

const COOKIE = 'checkpoint_session';
const cookieOptions = {
  httpOnly: true,
  sameSite: 'strict',
  secure: production || process.env.COOKIE_SECURE === 'true',
  path: '/',
  maxAge: 8 * 60 * 60 * 1000,
};

function readToken(req) {
  const bearer = req.headers.authorization;
  if (bearer?.startsWith('Bearer ')) return bearer.slice(7);
  const item = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith(COOKIE + '='));
  if (!item) return null;
  try { return decodeURIComponent(item.slice(COOKIE.length + 1)); } catch { return null; }
}

async function authenticate(req) {
  const token = readToken(req);
  if (!token) return null;
  try {
    const payload = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'], issuer: 'checkpoint', audience: 'checkpoint-app' });
    const row = await db.prepare(`SELECT u.id,u.name,u.email,u.role,u.position,u.department,u.avatar,u.avatar_file,
      u.must_change_password,u.totp_enabled,u.force_2fa_setup,u.admission_status,
      COALESCE(ac.configure_ai,0) AS can_configure_ai,
      COALESCE(ac.manage_users,0) AS can_manage_users,
      COALESCE(ac.manage_tasks,0) AS can_manage_tasks,
      COALESCE(ac.manage_teams,0) AS can_manage_teams,
      COALESCE(ac.view_metrics,0) AS can_view_metrics,
      s.authenticated_at,s.second_factor_at
      FROM users u JOIN auth_sessions s ON s.user_id=u.id
      LEFT JOIN admin_capabilities ac ON ac.user_id=u.id
      WHERE u.id=? AND s.id=? AND u.is_active=1 AND u.admission_status='active' AND s.expires_at > ?`).get(payload.sub, payload.sid, new Date().toISOString());
    if (!row) return null;
    const { authenticated_at, second_factor_at, avatar_file, ...user } = row;
    const authComplete = !user.must_change_password && user.totp_enabled && !user.force_2fa_setup && !!second_factor_at;
    return {
      authComplete: !!authComplete,
      user: { ...user, avatar_url: avatar_file ? '/api/auth/avatar' : null, auth_complete: !!authComplete, second_factor_verified: !!second_factor_at, must_change_password: !!user.must_change_password, totp_enabled: !!user.totp_enabled, force_2fa_setup: !!user.force_2fa_setup },
      sessionId: payload.sid,
      expiresAt: payload.exp * 1000,
      authenticatedAt: authenticated_at,
      secondFactorAt: second_factor_at,
    };
  } catch { return null; }
}

async function requireAuth(req, res, next) {
  try {
    const session = await authenticate(req);
    if (!session) return res.status(401).json({ error: 'Sua sessão expirou. Entre novamente.' });
    req.user = session.user;
    req.sessionId = session.sessionId;
    req.authSession = session;
    if (session.user.role === 'guest' && session.authComplete) {
      const path = req.originalUrl.split('?')[0];
      const allowedGuest = new Set([
        '/api/auth/me','/api/auth/logout','/api/auth/change-password',
        '/api/auth/2fa/status','/api/auth/reauthenticate',
        '/api/auth/2fa/recovery/regenerate',
      ]);
      if (!(allowedGuest.has(path) || (path==='/api/auth/avatar' && req.method==='GET'))) return res.status(403).json({
        code:'GUEST_LIMITED_ACCESS',
        error:'Sua conta está como Convidado. Um superior precisa definir seu nível de acesso.',
      });
    }
    if (!session.authComplete) {
      const path = req.originalUrl.split('?')[0];
      const allowed = new Set([
        '/api/auth/me','/api/auth/logout','/api/auth/change-password',
        '/api/auth/reauthenticate','/api/auth/2fa/status',
        '/api/auth/2fa/setup','/api/auth/2fa/verify','/api/auth/2fa/login',
      ]);
      if (!allowed.has(path)) return res.status(403).json({
        code: session.user.must_change_password ? 'PASSWORD_CHANGE_REQUIRED' : 'TWO_FACTOR_REQUIRED',
        error: 'Conclua a troca de senha e a verificação obrigatória em duas etapas para continuar.',
      });
    }
    next();
  } catch (error) { next(error); }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Entre para continuar.' });
    const inheritedLeader = isAdminMaster(req.user) && roles.includes('leader');
    const legacyManager = roleOf(req.user) === 'manager' && roles.includes('leader');
    if (!roles.includes(req.user.role) && !inheritedLeader && !legacyManager) {
      return res.status(403).json({ error: 'Você não tem permissão para esta ação.' });
    }
    next();
  };
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Entre para continuar.' });
    if (!hasPermission(req.user, permission)) return res.status(403).json({ error: 'Você não tem permissão para esta ação.' });
    next();
  };
}

function requireRecentStepUp({ maxAgeMs = 10 * 60 * 1000, secondFactor = true } = {}) {
  return (req, res, next) => {
    const authenticatedAt = Date.parse(req.authSession?.authenticatedAt || '');
    const factorAt = Date.parse(req.authSession?.secondFactorAt || '');
    const now = Date.now();
    if (!Number.isFinite(authenticatedAt) || now - authenticatedAt > maxAgeMs) {
      return res.status(403).json({ code: 'STEP_UP_REQUIRED', error: 'Confirme sua identidade novamente para continuar.' });
    }
    if (secondFactor && (!Number.isFinite(factorAt) || now - factorAt > maxAgeMs)) {
      return res.status(403).json({ code: 'SECOND_FACTOR_REQUIRED', error: 'Confirme o código do autenticador novamente para continuar.' });
    }
    next();
  };
}

module.exports = {
  requireAuth,
  requireRole,
  requirePermission,
  requireRecentStepUp,
  authenticate,
  readToken,
  COOKIE,
  cookieOptions,
};
