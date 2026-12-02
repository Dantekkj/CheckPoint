'use strict';

const { randomUUID } = require('crypto');
const db = require('../database');
const { ROLES, isKnownRole, isAdminMaster, isAdmin, canManageUser, managesTeam, hasPermission, PERMISSIONS } = require('../services/authorization');
const { recordAudit } = require('../services/audit');
const { encryptSecret, decryptSecret, encryptionReady } = require('../services/secret-box');
const recentFactor=require('../services/recent-2fa');
const { GEMINI_PURPOSE, DEFAULT_GEMINI_MODEL, testConnection: aiTestConnection, listGeminiModels } = require('../services/ai');

function fail(status, message, code) {
  const error = new Error(message);
  error.status = status;
  if (code) error.code = code;
  throw error;
}

function text(value, label, max, required = false) {
  if (value == null && !required) return null;
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(400, `${label} inválido.`);
  return value.trim();
}

function boolean(value, label) {
  if (typeof value !== 'boolean') fail(400, `${label} deve ser verdadeiro ou falso.`);
  return value ? 1 : 0;
}

function targetFrom(req, type) {
  if (type === 'team_member') return `${req.params.teamId || ''}:${req.params.userId || ''}`;
  return req.params.id || req.params.teamId || req.params.userId || null;
}

function adminAction(action, targetType, handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      try {
        await recordAudit(db, {
          actorUserId: req.user?.id,
          action,
          targetType,
          targetId: targetFrom(req, targetType),
          outcome: error.status && error.status < 500 ? 'denied' : 'failed',
          details: { status: error.status || 500, reason: error.code || 'operation_failed' },
        });
      } catch { /* A falha de auditoria não pode ocultar o erro original. */ }
      next(error);
    }
  };
}

async function safeUser(id, connection = db) {
  const user = await connection.prepare(`SELECT id,name,email,role,position,avatar,is_active,
    totp_enabled,totp_configured_at,force_2fa_setup,created_at FROM users WHERE id=?`).get(id);
  if (!user) fail(404, 'Colaborador não encontrado.');
  return { ...user, is_active: !!user.is_active, totp_enabled: !!user.totp_enabled, force_2fa_setup: !!user.force_2fa_setup };
}

const overview = adminAction('admin.overview.view', 'organization', async (_req, res) => {
  const users = (await db.prepare(`SELECT u.id,u.name,u.email,u.role,u.position,u.avatar,u.is_active,u.totp_enabled,
    u.totp_configured_at,u.force_2fa_setup,u.created_at,
    COALESCE(ac.configure_ai,0) configure_ai,COALESCE(ac.manage_users,0) manage_users,COALESCE(ac.manage_tasks,0) manage_tasks,
    COALESCE(ac.manage_teams,0) manage_teams,COALESCE(ac.view_metrics,0) view_metrics
    FROM users u LEFT JOIN admin_capabilities ac ON ac.user_id=u.id WHERE u.deleted_at IS NULL ORDER BY u.name`).all()).map(user => ({ ...user, is_active: !!user.is_active, totp_enabled: !!user.totp_enabled, force_2fa_setup: !!user.force_2fa_setup }));
  const teams = await db.prepare('SELECT * FROM teams ORDER BY is_active DESC,name').all();
  for (const team of teams) {
    team.is_active = !!team.is_active;
    team.members = await db.prepare(`SELECT tm.user_id,tm.membership_role,u.name,u.role,u.is_active
      FROM team_members tm JOIN users u ON u.id=tm.user_id
      WHERE tm.team_id=? ORDER BY tm.membership_role DESC,u.name`).all(team.id);
  }
  const policy = await db.prepare(`SELECT require_2fa_admin_master,require_2fa_leaders,
    ai_enabled,ai_privacy_approved,session_duration_hours,updated_at FROM organization_policies WHERE id=1`).get();
  const audit = await db.prepare(`SELECT a.id,a.action,a.target_type,a.target_id,a.outcome,a.details_json,a.created_at,
    u.name AS actor_name FROM admin_audit_events a LEFT JOIN users u ON u.id=a.actor_user_id
    ORDER BY a.created_at DESC,a.rowid DESC LIMIT 100`).all();
  res.json({
    users,
    teams,
    policy: {
      require_2fa_admin_master: true,
      require_2fa_leaders: !!policy?.require_2fa_leaders,
      session_duration_hours:policy?.session_duration_hours||8,
      ai_enabled: !!policy?.ai_enabled,
      ai_privacy_approved: !!policy?.ai_privacy_approved,
      updated_at: policy?.updated_at || null,
    },
    audit: audit.map(event => {
      let details = {};
      try { details = JSON.parse(event.details_json || '{}'); } catch { details = {}; }
      const { details_json, ...safe } = event;
      return { ...safe, details };
    }),
  });
});

const updateRole = adminAction('admin.user.role.update', 'user', async (req, res) => {
  const role = req.body?.role;
  if (!isKnownRole(role) || role===ROLES.ADMIN_MASTER) fail(400, 'Papel administrativo inválido ou reservado ao único Admin Master.');
  if (req.params.id === req.user.id) fail(400, 'Você não pode alterar o papel da própria conta.', 'self_role_change');
  const updated = await db.transaction(async tx => {
    const target = await tx.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
    if (!target) fail(404, 'Colaborador não encontrado.');
    if (target.role === ROLES.ADMIN_MASTER) fail(403, 'O único Admin Master não pode ter seu papel alterado.');
    
    const policy = await tx.prepare('SELECT require_2fa_leaders FROM organization_policies WHERE id=1').get();
    let forceSetup = target.force_2fa_setup;
    let forceReason = target.force_2fa_reason;
    if (!target.totp_enabled) {
      forceSetup = 1;
      forceReason = 'policy';
    } else if (forceReason === 'policy') {
      forceSetup = 1;
      forceReason = 'required';
    }
    await tx.prepare('UPDATE users SET role=?,force_2fa_setup=?,force_2fa_reason=? WHERE id=?')
      .run(role, forceSetup, forceReason, target.id);
    if (role === ROLES.LEADER && target.role !== ROLES.LEADER) {
      await tx.prepare(`INSERT OR IGNORE INTO leader_scope_state(user_id,is_scoped,configured_by,configured_at)
        VALUES(?,1,?,?)`).run(target.id, req.user.id, new Date().toISOString());
    }
    if (role === ROLES.MEMBER) {
      await tx.prepare("UPDATE team_members SET membership_role='member' WHERE user_id=? AND membership_role='leader'").run(target.id);
    }
    await tx.prepare('DELETE FROM admin_capabilities WHERE user_id=?').run(target.id);
    await tx.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(target.id);
    await recentFactor.revokeUser(tx,target.id);
    await recordAudit(tx, {
      actorUserId: req.user.id,
      action: 'admin.user.role.update',
      targetType: 'user',
      targetId: target.id,
      outcome: 'success',
      details: { previous_role: target.role, new_role: role },
    });
    return safeUser(target.id, tx);
  });
  res.json(updated);
});

const updateStatus = adminAction('admin.user.status.update', 'user', async (req, res) => {
  if (req.params.id === req.user.id) fail(400, 'Você não pode alterar o status da própria conta.', 'self_status_change');
  const active = boolean(req.body?.is_active, 'Status');
  const updated = await db.transaction(async tx => {
    const target = await tx.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
    if (!target) fail(404, 'Colaborador não encontrado.');
    if (!active && target.role === ROLES.ADMIN_MASTER && target.is_active) {
      const count = await tx.prepare("SELECT COUNT(*) AS count FROM users WHERE role='admin_master' AND is_active=1").get();
      if (count.count <= 1) fail(409, 'O último Admin Master ativo não pode ser desativado.', 'last_active_admin');
    }
    await tx.prepare('UPDATE users SET is_active=? WHERE id=?').run(active, target.id);
    if (!active) await tx.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(target.id);
    await recordAudit(tx, {
      actorUserId: req.user.id,
      action: 'admin.user.status.update',
      targetType: 'user',
      targetId: target.id,
      outcome: 'success',
      details: { previous_active: !!target.is_active, new_active: !!active },
    });
    return safeUser(target.id, tx);
  });
  res.json(updated);
});

const createTeam = adminAction('admin.team.create', 'team', async (req, res) => {
  const name = text(req.body?.name, 'Nome da equipe', 120, true);
  const description = text(req.body?.description, 'Descrição', 1000);
  const id = 'team-' + randomUUID();
  const now = new Date().toISOString();
  try {
    await db.transaction(async tx => {
      await tx.prepare(`INSERT INTO teams(id,name,description,is_active,created_by,created_at,updated_at)
        VALUES(?,?,?,1,?,?,?)`).run(id, name, description, req.user.id, now, now);
      if(!isAdminMaster(req.user)) {
        await tx.prepare(`INSERT INTO team_members(team_id,user_id,membership_role,added_by,added_at)
          VALUES(?,?,'leader',?,?)`).run(id,req.user.id,req.user.id,now);
      }
      await recordAudit(tx, { actorUserId: req.user.id, action: 'admin.team.create', targetType: 'team', targetId: id, outcome: 'success', details: { name } });
    });
  } catch (error) {
    if (/UNIQUE/i.test(error.message)) fail(409, 'Já existe uma equipe com esse nome.');
    throw error;
  }
  res.status(201).json(await db.prepare('SELECT * FROM teams WHERE id=?').get(id));
});

const updateTeam = adminAction('admin.team.update', 'team', async (req, res) => {
  const allowed = new Set(['name', 'description', 'is_active']);
  if (!Object.keys(req.body || {}).some(key => allowed.has(key))) fail(400, 'Informe uma alteração para a equipe.');
  const updated = await db.transaction(async tx => {
    const team = await tx.prepare('SELECT * FROM teams WHERE id=?').get(req.params.id);
    if (!team) fail(404, 'Equipe não encontrada.');
    if (!isAdminMaster(req.user) && !await managesTeam(tx,req.user,team.id)) fail(403,'Equipe fora do seu escopo.');
    const name = req.body.name === undefined ? team.name : text(req.body.name, 'Nome da equipe', 120, true);
    const description = req.body.description === undefined ? team.description : text(req.body.description, 'Descrição', 1000);
    const active = req.body.is_active === undefined ? team.is_active : boolean(req.body.is_active, 'Status');
    await tx.prepare('UPDATE teams SET name=?,description=?,is_active=?,updated_at=? WHERE id=?')
      .run(name, description, active, new Date().toISOString(), team.id);
    await recordAudit(tx, { actorUserId: req.user.id, action: 'admin.team.update', targetType: 'team', targetId: team.id, outcome: 'success', details: { name, is_active: !!active } });
    return tx.prepare('SELECT * FROM teams WHERE id=?').get(team.id);
  });
  res.json({ ...updated, is_active: !!updated.is_active });
});

const assignTeamMember = adminAction('admin.team.member.assign', 'team_member', async (req, res) => {
  const membershipRole = req.body?.membership_role;
  if (!['member', 'leader'].includes(membershipRole)) fail(400, 'Função na equipe inválida.');
  const membership = await db.transaction(async tx => {
    const team = await tx.prepare('SELECT id FROM teams WHERE id=? AND is_active=1').get(req.params.teamId);
    if (!team) fail(404, 'Equipe ativa não encontrada.');
    if(!isAdminMaster(req.user) && !await managesTeam(tx,req.user,team.id)) fail(403,'Equipe fora do seu escopo.');
    const user = await tx.prepare('SELECT id,role,is_active FROM users WHERE id=?').get(req.params.userId);
    if (!user || !user.is_active) fail(404, 'Colaborador ativo não encontrado.');
    if (!isAdminMaster(req.user)) {
      // Um Admin com permissão de usuários pode acolher um funcionário ainda
      // sem equipe, mas não pode retirar pessoas de equipes alheias.
      const activeMembership=await tx.prepare(`SELECT 1 FROM team_members tm
        JOIN teams t ON t.id=tm.team_id AND t.is_active=1
        WHERE tm.user_id=? LIMIT 1`).get(user.id);
      const canAdopt=!activeMembership && isAdmin(req.user) && hasPermission(req.user,PERMISSIONS.MANAGE_USERS);
      if (user.role!=='employee' || (!await canManageUser(tx,req.user,user.id) && !canAdopt))
        fail(403,'Somente funcionários sob seu escopo ou ainda sem equipe podem ser vinculados.');
    }
    if (membershipRole === 'leader' && ![ROLES.MANAGER, ROLES.ADMIN, ROLES.ADMIN_MASTER].includes(user.role)) {
      fail(409, 'Promova o colaborador a Líder antes de atribuir a liderança da equipe.');
    }
    await tx.prepare(`INSERT INTO team_members(team_id,user_id,membership_role,added_by,added_at)
      VALUES(?,?,?,?,?) ON CONFLICT(team_id,user_id) DO UPDATE SET membership_role=excluded.membership_role,added_by=excluded.added_by,added_at=excluded.added_at`)
      .run(team.id, user.id, membershipRole, req.user.id, new Date().toISOString());
    if (membershipRole === 'leader') {
      await tx.prepare(`INSERT OR IGNORE INTO leader_scope_state(user_id,is_scoped,configured_by,configured_at)
        VALUES(?,1,?,?)`).run(user.id, req.user.id, new Date().toISOString());
    }
    await recordAudit(tx, { actorUserId: req.user.id, action: 'admin.team.member.assign', targetType: 'team_member', targetId: `${team.id}:${user.id}`, outcome: 'success', details: { membership_role: membershipRole } });
    return tx.prepare(`SELECT tm.user_id,tm.membership_role,u.name,u.role,u.is_active
      FROM team_members tm JOIN users u ON u.id=tm.user_id WHERE tm.team_id=? AND tm.user_id=?`).get(team.id, user.id);
  });
  res.json(membership);
});

const removeTeamMember = adminAction('admin.team.member.remove', 'team_member', async (req, res) => {
  await db.transaction(async tx => {
    const membership = await tx.prepare('SELECT * FROM team_members WHERE team_id=? AND user_id=?').get(req.params.teamId, req.params.userId);
    if (!membership) fail(404, 'Vínculo de equipe não encontrado.');
    if (!isAdminMaster(req.user)) {
      const target=await tx.prepare('SELECT role FROM users WHERE id=?').get(req.params.userId);
      if(!await managesTeam(tx,req.user,req.params.teamId)||target?.role!=='employee'||req.params.userId===req.user.id) fail(403,'Vínculo fora do seu escopo.');
    }
    await tx.prepare('DELETE FROM team_members WHERE team_id=? AND user_id=?').run(req.params.teamId, req.params.userId);
    await recordAudit(tx, { actorUserId: req.user.id, action: 'admin.team.member.remove', targetType: 'team_member', targetId: `${req.params.teamId}:${req.params.userId}`, outcome: 'success', details: { membership_role: membership.membership_role } });
  });
  res.json({ message: 'Colaborador removido da equipe.' });
});

const updatePolicies = adminAction('admin.policies.update', 'organization', async (req, res) => {
  const allowed = ['ai_enabled', 'ai_privacy_approved', 'session_duration_hours'];
  if (Object.keys(req.body || {}).some(key => !allowed.includes(key)) || !Object.keys(req.body || {}).length) fail(400, 'Política inválida. A autenticação 2FA é obrigatória para todos.');
  const updated = await db.transaction(async tx => {
    const current = await tx.prepare('SELECT * FROM organization_policies WHERE id=1').get();
    const next = { ...current };
    for (const key of allowed) if (req.body[key] !== undefined) {
      if(key==='session_duration_hours') {if(![1,4,8].includes(req.body[key]))fail(400,'Duração de sessão deve ser 1, 4 ou 8 horas.');next[key]=req.body[key];}
      else next[key]=boolean(req.body[key],key);
    }
    if (next.ai_enabled && !next.ai_privacy_approved) fail(409, 'A IA só pode ser habilitada após aprovação administrativa de privacidade.');
    const now = new Date().toISOString();
    await tx.prepare(`UPDATE organization_policies SET require_2fa_leaders=?,ai_enabled=?,
      ai_privacy_approved=?,session_duration_hours=?,updated_by=?,updated_at=? WHERE id=1`)
      .run(next.require_2fa_leaders, next.ai_enabled, next.ai_privacy_approved, next.session_duration_hours,req.user.id, now);
    if (current.require_2fa_leaders !== next.require_2fa_leaders) {
      if (next.require_2fa_leaders) {
        await tx.prepare(`UPDATE users SET force_2fa_setup=1,force_2fa_reason='policy'
          WHERE role='manager' AND is_active=1 AND totp_enabled=0`).run();
        await tx.prepare(`DELETE FROM auth_sessions WHERE user_id IN
          (SELECT id FROM users WHERE role='manager' AND force_2fa_setup=1 AND force_2fa_reason='policy')`).run();
      } else {
        await tx.prepare(`UPDATE users SET force_2fa_setup=0,force_2fa_reason=NULL
          WHERE role='manager' AND force_2fa_reason='policy'`).run();
      }
    }
    await recordAudit(tx, { actorUserId: req.user.id, action: 'admin.policies.update', targetType: 'organization', targetId: '1', outcome: 'success', details: { require_2fa_leaders: !!next.require_2fa_leaders, ai_enabled: !!next.ai_enabled, ai_privacy_approved: !!next.ai_privacy_approved } });
    return { require_2fa_admin_master: true, require_2fa_leaders: !!next.require_2fa_leaders, ai_enabled: !!next.ai_enabled, ai_privacy_approved: !!next.ai_privacy_approved, session_duration_hours:next.session_duration_hours,updated_at: now };
  });
  res.json(updated);
});

const resetTwoFactor = adminAction('admin.user.2fa.reset', 'user', async (req, res) => {
  if (req.params.id === req.user.id) fail(400, 'Use seus códigos de recuperação ou o fluxo protegido da própria conta.', 'self_2fa_reset');
  const updated = await db.transaction(async tx => {
    const target = await tx.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
    if (!target) fail(404, 'Colaborador não encontrado.');
    if (target.role === ROLES.ADMIN_MASTER) fail(409, 'O 2FA do Admin Master exige recuperação especial.', 'admin_2fa_reset_forbidden');
    if (!isAdminMaster(req.user)) {
      if (target.role === ROLES.ADMIN || !isAdmin(req.user) || !await canManageUser(tx, req.user, target.id)) {
        fail(403,'Você não pode redefinir o 2FA desta conta.', 'admin_2fa_reset_forbidden');
      }
    }
    if (!target.totp_enabled && !target.totp_secret && !target.totp_secret_encrypted) fail(409, 'Esta conta ainda não possui 2FA ativo.');
    await tx.prepare(`UPDATE users SET totp_enabled=0,totp_secret=NULL,totp_secret_encrypted=NULL,
      totp_configured_at=NULL,totp_last_used_step=NULL,force_2fa_setup=1,force_2fa_reason='recovery' WHERE id=?`).run(target.id);
    await tx.prepare('DELETE FROM totp_recovery_codes WHERE user_id=?').run(target.id);
    await tx.prepare('DELETE FROM totp_setup_challenges WHERE user_id=?').run(target.id);
    await tx.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(target.id);
    await recentFactor.revokeUser(tx,target.id);
    await recordAudit(tx, {
      actorUserId: req.user.id,
      action: 'admin.user.2fa.reset',
      targetType: 'user',
      targetId: target.id,
      outcome: 'success',
      details: { forced_enrollment: true },
    });
    return safeUser(target.id, tx);
  });
  res.json({ ...updated, message: '2FA redefinido. A conta deverá cadastrar um novo autenticador no próximo acesso.' });
});

// User deletion is an audited archive to preserve FK-linked task and document history.
// Only the unique Master may perform this action.
const archiveUser = adminAction('admin.user.archive','user',async(req,res)=>{
  if(req.params.id===req.user.id)fail(400,'O Admin Master não pode excluir a própria conta.');
  const archived=await db.transaction(async tx=>{
    const target=await tx.prepare('SELECT id,role,deleted_at FROM users WHERE id=?').get(req.params.id);
    if(!target || target.deleted_at)fail(404,'Conta não encontrada.');
    if(target.role===ROLES.ADMIN_MASTER)fail(403,'O Admin Master não pode ser excluído.');
    const now=new Date().toISOString();
    // Pseudonymize personal login data while preserving operational referential integrity.
    await tx.prepare(`UPDATE users SET is_active=0,admission_status='rejected',deleted_at=?,
      name='Conta removida',email=?,position=NULL,department=NULL,avatar_file=NULL,
      password=?,totp_enabled=0,totp_secret=NULL,totp_secret_encrypted=NULL WHERE id=?`)
      .run(now,`removed-${target.id}@invalid.local`,require('node:crypto').randomBytes(40).toString('hex'),target.id);
    await tx.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(target.id);
    await tx.prepare('DELETE FROM totp_recovery_codes WHERE user_id=?').run(target.id);
    await tx.prepare('DELETE FROM totp_setup_challenges WHERE user_id=?').run(target.id);
    await recentFactor.revokeUser(tx,target.id);
    await tx.prepare('DELETE FROM team_members WHERE user_id=?').run(target.id);
    await recordAudit(tx,{actorUserId:req.user.id,action:'admin.user.archive',targetType:'user',targetId:target.id,outcome:'success',details:{previous_role:target.role,preserved_history:true}});
    return target.id;
  });
  res.json({message:'Conta removida do acesso. Histórico de tarefas e documentos preservado.',id:archived});
});

const resetUserPassword = adminAction('admin.user.password.reset','user',async(req,res)=>{
  const bcrypt=require('bcryptjs');
  const {generateTemporaryPassword}=require('./users.controller');
  const target=await db.prepare('SELECT id,role,is_active,deleted_at FROM users WHERE id=?').get(req.params.id);
  if(!target || target.deleted_at || !target.is_active)fail(404,'Conta ativa não encontrada.');
  if(req.params.id===req.user.id || target.role===ROLES.ADMIN_MASTER)fail(403,'Não é possível redefinir esta senha por aqui.');
  if(!isAdminMaster(req.user)){
    if(!isAdmin(req.user)||target.role===ROLES.ADMIN||!await canManageUser(db,req.user,target.id))
      fail(403,'Conta fora da sua autorização.');
  }
  const temporary=generateTemporaryPassword(12);
  const hash=await bcrypt.hash(temporary,12);
  await db.transaction(async tx=>{
    await tx.prepare('UPDATE users SET password=?,must_change_password=1 WHERE id=?').run(hash,target.id);
    await tx.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(target.id);
    await recentFactor.revokeUser(tx,target.id);
    await recordAudit(tx,{actorUserId:req.user.id,action:'admin.user.password.reset',targetType:'user',targetId:target.id,outcome:'success',details:{revoked_sessions:true}});
  });
  res.set('Cache-Control','no-store');
  res.json({temporary_password:temporary,message:'Senha temporária gerada. Compartilhe em canal seguro. O usuário deverá alterá-la.'});
});

const getAiConfig = adminAction('admin.ai.config.view', 'organization', async (_req, res) => {
  const policy = await db.prepare(`SELECT ai_enabled,ai_privacy_approved,ai_provider,ai_model,
    ai_api_key_encrypted,ai_transcription_enabled,ai_last_tested_at,ai_last_test_status,
    ai_last_test_message,updated_at FROM organization_policies WHERE id=1`).get();

  let hasKey = false;
  let keyPreview = null;
  if (policy?.ai_api_key_encrypted && encryptionReady()) {
    try {
      const dec = decryptSecret(policy.ai_api_key_encrypted, GEMINI_PURPOSE);
      if (dec) {
        hasKey = true;
        const last4 = dec.slice(-4);
        keyPreview = `••••••••••••${last4}`;
      }
    } catch {
      hasKey = false;
    }
  }

  res.json({
    ai_enabled: !!policy?.ai_enabled,
    ai_privacy_approved: !!policy?.ai_privacy_approved,
    ai_transcription_enabled: policy?.ai_transcription_enabled !== undefined ? !!policy.ai_transcription_enabled : true,
    ai_provider: policy?.ai_provider || 'gemini',
    ai_model: policy?.ai_model || DEFAULT_GEMINI_MODEL,
    has_api_key: hasKey,
    key_preview: keyPreview,
    last_tested_at: policy?.ai_last_tested_at || null,
    last_test_status: policy?.ai_last_test_status || null,
    last_test_message: policy?.ai_last_test_message || null,
    updated_at: policy?.updated_at || null,
    available_models: [], // Endpoint /admin/ai/models consulta disponibilidade real por chave.
  });
});

const updateAiConfig = adminAction('admin.ai.config.update', 'organization', async (req, res) => {
  if (!encryptionReady()) fail(503, 'A chave mestra do servidor (CHECKPOINT_MASTER_KEY) deve estar configurada para proteger a chave de API.');
  const { ai_enabled, ai_privacy_approved, ai_transcription_enabled, ai_provider, ai_model, api_key } = req.body || {};
  // CONFIGURE_AI is checked by the route. It delegates management of the Gemini
  // integration, including its provider-specific data-processing authorization.
  // This is deliberately distinct from organization-wide policies, which still
  // require ADMIN_ORGANIZATION on /admin/policies. Per-user AI consent remains
  // independently enforced by the AI endpoints.

  const updated = await db.transaction(async tx => {
    const current = await tx.prepare('SELECT * FROM organization_policies WHERE id=1').get();
    if (!current) fail(404, 'Políticas organizacionais não encontradas.');

    let nextApiKeyEncrypted = current.ai_api_key_encrypted;
    let keyWasUpdated = false;

    if (api_key !== undefined) {
      const cleanKey = typeof api_key === 'string' ? api_key.trim() : '';
      if (cleanKey) {
        if (!cleanKey.startsWith('AIza') && cleanKey.length < 20) {
          fail(400, 'A chave da API Gemini deve ter o formato padrão fornecido pelo Google AI Studio.');
        }
        nextApiKeyEncrypted = encryptSecret(cleanKey, GEMINI_PURPOSE);
        keyWasUpdated = true;
      } else if (api_key === null || cleanKey === '') {
        nextApiKeyEncrypted = null;
        keyWasUpdated = true;
      }
    }

    const nextEnabled = ai_enabled !== undefined ? boolean(ai_enabled, 'ai_enabled') : current.ai_enabled;
    const nextPrivacy = ai_privacy_approved !== undefined ? boolean(ai_privacy_approved, 'ai_privacy_approved') : current.ai_privacy_approved;
    const nextTranscription = ai_transcription_enabled !== undefined ? boolean(ai_transcription_enabled, 'ai_transcription_enabled') : (current.ai_transcription_enabled !== undefined ? current.ai_transcription_enabled : 1);
    const nextProvider = typeof ai_provider === 'string' && ['gemini', 'compatible', 'ollama'].includes(ai_provider) ? ai_provider : (current.ai_provider || 'gemini');
    const nextModel = text(ai_model, 'Modelo de IA', 100) || current.ai_model || DEFAULT_GEMINI_MODEL;

    if (nextEnabled && !nextPrivacy) {
      fail(409, 'A IA só pode ser habilitada após aprovação administrativa explícita de privacidade.');
    }
    if (nextEnabled && !nextApiKeyEncrypted && nextProvider === 'gemini') {
      fail(400, 'Configure a chave de API do Gemini antes de habilitar o serviço.');
    }

    const now = new Date().toISOString();
    await tx.prepare(`UPDATE organization_policies SET
      ai_enabled=?, ai_privacy_approved=?, ai_transcription_enabled=?,
      ai_provider=?, ai_model=?, ai_api_key_encrypted=?, updated_by=?, updated_at=?
      WHERE id=1`).run(
        nextEnabled, nextPrivacy, nextTranscription,
        nextProvider, nextModel, nextApiKeyEncrypted, req.user.id, now
      );

    await recordAudit(tx, {
      actorUserId: req.user.id,
      action: 'admin.ai.config.update',
      targetType: 'organization',
      targetId: '1',
      outcome: 'success',
      details: {
        ai_enabled: !!nextEnabled,
        ai_privacy_approved: !!nextPrivacy,
        ai_transcription_enabled: !!nextTranscription,
        ai_provider: nextProvider,
        ai_model: nextModel,
        key_updated: keyWasUpdated,
      },
    });

    return {
      ai_enabled: !!nextEnabled,
      ai_privacy_approved: !!nextPrivacy,
      ai_transcription_enabled: !!nextTranscription,
      ai_provider: nextProvider,
      ai_model: nextModel,
      has_api_key: !!nextApiKeyEncrypted,
      key_preview: nextApiKeyEncrypted ? '••••••••••••••••' : null,
      updated_at: now,
    };
  });

  res.json({ message: 'Configurações de Inteligência Artificial atualizadas com sucesso.', ...updated });
});

const fetchAiModels = adminAction('admin.ai.models.list', 'organization', async (req,res) => {
  let key = typeof req.body?.api_key === 'string' ? req.body.api_key.trim() : '';
  if (!key) {
    const policy=await db.prepare('SELECT ai_api_key_encrypted FROM organization_policies WHERE id=1').get();
    if (policy?.ai_api_key_encrypted && encryptionReady()) {
      try { key=decryptSecret(policy.ai_api_key_encrypted,GEMINI_PURPOSE); } catch { key=''; }
    }
  }
  if (!key) fail(400,'Cadastre a chave Gemini ou insira a chave para consultar os modelos.');
  const models=await listGeminiModels(key);
  res.set('Cache-Control','no-store');
  res.json({models, message:models.length?'Modelos disponíveis nesta chave':'Nenhum modelo compatível com generateContent foi encontrado nesta chave.'});
});

const testAiConnection = adminAction('admin.ai.test', 'organization', async (req, res) => {
  const { api_key, model, provider } = req.body || {};
  let targetKey = typeof api_key === 'string' && api_key.trim() ? api_key.trim() : '';

  if (!targetKey) {
    const policy = await db.prepare('SELECT ai_api_key_encrypted FROM organization_policies WHERE id=1').get();
    if (policy?.ai_api_key_encrypted && encryptionReady()) {
      try { targetKey = decryptSecret(policy.ai_api_key_encrypted, GEMINI_PURPOSE); } catch { targetKey = ''; }
    }
  }

  if (!targetKey) {
    fail(400, 'Nenhuma chave de API fornecida ou cadastrada para realizar o teste.');
  }

  const targetProvider = provider || 'gemini';
  const targetModel = model || DEFAULT_GEMINI_MODEL;

  const result = await aiTestConnection({ apiKey: targetKey, model: targetModel, provider: targetProvider });

  const now = new Date().toISOString();
  await db.prepare(`UPDATE organization_policies SET
    ai_last_tested_at=?, ai_last_test_status=?, ai_last_test_message=? WHERE id=1`)
    .run(now, result.ok ? 'ok' : 'error', result.message);

  await recordAudit(db, {
    actorUserId: req.user.id,
    action: 'admin.ai.test',
    targetType: 'organization',
    targetId: '1',
    outcome: result.ok ? 'success' : 'failed',
    details: {
      provider: targetProvider,
      model: targetModel,
      latency_ms: result.latency_ms || 0,
      ok: result.ok,
    },
  });

  res.json({ ...result, tested_at: now });
});

const updateAdminCapabilities = adminAction('admin.capabilities.update', 'user', async (req,res) => {
  if(req.params.id===req.user.id) fail(403,'Você não pode alterar suas próprias permissões.');
  const allowed=['configure_ai','manage_users','manage_tasks','manage_teams','view_metrics'];
  if(!req.body || Object.keys(req.body).some(k=>!allowed.includes(k))) fail(400,'Permissões inválidas.');
  const next={};
  for(const key of allowed) {
    if(typeof req.body[key]!=='boolean') fail(400,`Informe ${key} como verdadeiro ou falso.`);
    next[key]=req.body[key]?1:0;
  }
  await db.transaction(async tx=>{
    const target=await tx.prepare('SELECT id,role FROM users WHERE id=?').get(req.params.id);
    if(!target||target.role!==ROLES.ADMIN) fail(409,'Somente administradores delegados podem receber essas capacidades.');
    await tx.prepare(`INSERT INTO admin_capabilities
      (user_id,configure_ai,manage_users,manage_tasks,manage_teams,view_metrics,assigned_by,updated_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET configure_ai=excluded.configure_ai,
      manage_users=excluded.manage_users,manage_tasks=excluded.manage_tasks,manage_teams=excluded.manage_teams,
      view_metrics=excluded.view_metrics,assigned_by=excluded.assigned_by,updated_at=excluded.updated_at`)
      .run(target.id,next.configure_ai,next.manage_users,next.manage_tasks,next.manage_teams,next.view_metrics,req.user.id,new Date().toISOString());
    await tx.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(target.id);
    await recentFactor.revokeUser(tx,target.id);
    await recordAudit(tx,{actorUserId:req.user.id,action:'admin.capabilities.update',targetType:'user',targetId:target.id,
      outcome:'success',details:next});
  });
  res.json({message:'Capacidades atualizadas; sessões antigas revogadas.'});
});

module.exports = {
  overview,
  updateRole,
  updateStatus,
  createTeam,
  updateTeam,
  assignTeamMember,
  removeTeamMember,
  updatePolicies,
  resetTwoFactor,
  updateAdminCapabilities,
  getAiConfig,
  updateAiConfig,
  testAiConnection,
  archiveUser,
  resetUserPassword,
  fetchAiModels,
};
