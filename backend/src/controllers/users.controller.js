'use strict';

const db = require('../database');
const bcrypt = require('bcryptjs');
const { randomUUID, randomInt } = require('node:crypto');
const { recordAudit } = require('../services/audit');
const { ensureExtension } = require('../services/extension-numbers');
const { ROLES, isAdminMaster, isAdmin, isManager, canManageUser, canManageTeamMember, managesTeam, hasPermission, PERMISSIONS } = require('../services/authorization');

const wrap = fn => async (req, res, next) => { try { await fn(req, res); } catch (error) { next(error); } };

const availableTeams=wrap(async(req,res)=>{
  if(!isManager(req.user) || !(hasPermission(req.user,PERMISSIONS.MANAGE_USERS)||hasPermission(req.user,PERMISSIONS.MANAGE_TEAMS)))
    return res.status(403).json({error:'Sem permissão para administrar equipes.'});
  const teams=isAdminMaster(req.user)
    ? await db.prepare('SELECT id,name FROM teams WHERE is_active=1 ORDER BY name').all()
    : await db.prepare(`SELECT t.id,t.name FROM teams t
        JOIN team_members tm ON tm.team_id=t.id AND tm.membership_role='leader'
        WHERE t.is_active=1 AND tm.user_id=? ORDER BY t.name`).all(req.user.id);
  res.json({teams});
});

const listUsers = wrap(async (req, res) => {
  const includeInactive = isManager(req.user) && req.query.include_inactive === 'true';
  let users = await db.prepare(`SELECT id,name,email,role,position,avatar,is_active,department,admission_status,totp_enabled FROM users
    WHERE admission_status='active' AND deleted_at IS NULL ${includeInactive ? '' : 'AND is_active=1'} ORDER BY name`).all();
  // A administração precisa receber vínculos existentes para não apresentar um
  // seletor vazio após salvar. Apenas Master/Admin autorizado recebe os vínculos
  // de todo o diretório; gestores e funcionários mantêm a resposta limitada.
  if (isAdminMaster(req.user) || (isAdmin(req.user) && hasPermission(req.user,PERMISSIONS.MANAGE_USERS))) {
    const memberships = await db.prepare(`SELECT tm.user_id,tm.team_id,tm.membership_role,t.name AS team_name
      FROM team_members tm JOIN teams t ON t.id=tm.team_id AND t.is_active=1
      JOIN users u ON u.id=tm.user_id AND u.deleted_at IS NULL
      ORDER BY t.name`).all();
    const byUser = new Map();
    for (const membership of memberships) {
      if (!byUser.has(membership.user_id)) byUser.set(membership.user_id, []);
      byUser.get(membership.user_id).push({id:membership.team_id,name:membership.team_name,role:membership.membership_role});
    }
    users=users.map(user=>({...user,teams:byUser.get(user.id)||[]}));
  }
  if (!isAdminMaster(req.user)) {
    if (isAdmin(req.user) && hasPermission(req.user,PERMISSIONS.MANAGE_USERS)) {
      // Administração vê o diretório, mas mutações seguem restritas ao escopo.
    } else if (req.user.role==='manager') {
      const visible=[];
      for(const user of users) if(user.id===req.user.id || await canManageTeamMember(db,req.user,user.id))visible.push(user);
      users=visible.map(({id,name,role,position,avatar,department})=>({id,name,role,position,avatar,department}));
    } else {
      // Contatos operacionais: nunca expor e-mail/status/2FA de terceiros.
      users=users.map(({id,name,role,position,avatar})=>({id,name,role,position,avatar}));
    }
  }
  res.json(users);
});

const getUser = wrap(async (req, res) => {
  const user = await db.prepare("SELECT id,name,email,role,position,avatar,is_active,department,admission_status,totp_enabled FROM users WHERE id=? AND admission_status='active' AND deleted_at IS NULL").get(req.params.id);
  if (!user || (!isAdminMaster(req.user) && !(isAdmin(req.user)&&hasPermission(req.user,PERMISSIONS.MANAGE_USERS)) && user.id!==req.user.id && !await canManageTeamMember(db,req.user,user.id))) {
    return res.status(404).json({ error: 'Colaborador não encontrado.' });
  }
  const stats = await db.prepare(`SELECT COUNT(*) total_assigned,COALESCE(SUM(status='approved'),0) approved,
    COALESCE(SUM(status='pending'),0) pending,COALESCE(SUM(status='returned'),0) returned,
    COALESCE(SUM(status='executor_done'),0) awaiting_validation,COALESCE(SUM(return_count),0) total_returns
    FROM tasks WHERE assignee_id=? AND is_personal=0`).get(user.id);
  stats.approval_rate = stats.approved + stats.total_returns ? Math.round(100 * stats.approved / (stats.approved + stats.total_returns)) : 0;
  res.json({ ...user, stats });
});

// User provisioning is internal: credentials belong to the named employee and
// are never created by an unauthenticated visitor or chosen by the account owner.
function generateTemporaryPassword(length=12) {
  const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%';
  return Array.from({length},()=>alphabet[randomInt(alphabet.length)]).join('');
}

const createUser = wrap(async (req, res) => {
  const { name,email,role='guest',position,department,team_id,admin_area,generate_password=true } = req.body || {};
  const generated = generate_password === true;
  const password = generated ? generateTemporaryPassword() : req.body?.password;
  const cleanName=typeof name==='string'?name.trim():'';
  const cleanEmail=typeof email==='string'?email.trim().toLowerCase():'';
  if (!cleanName || cleanName.length>120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length>254 ||
      typeof password!=='string' || password.length<8 || Buffer.byteLength(password)>72 ||
      !['guest','employee','manager','admin'].includes(role) ||
      (position!=null && (typeof position!=='string'||position.length>120)) ||
      (department!=null && (typeof department!=='string'||department.length>120)) ||
      (team_id!=null && (typeof team_id!=='string'||team_id.length>100)) ||
      (role==='admin' && !['ti','comercial'].includes(admin_area))) {
    return res.status(400).json({error:'Revise nome, e-mail, nível, departamento e senha (8 a 72 bytes).'});
  }
  const master=isAdminMaster(req.user);
  if(role==='admin' && !master) return res.status(403).json({error:'Somente Admin Master pode criar outro administrador.'});
  if(role==='manager' && !(master || (isAdmin(req.user)&&hasPermission(req.user,PERMISSIONS.MANAGE_USERS))))
    return res.status(403).json({error:'Somente Master ou Admin delegado pode criar gestores.'});
  // O Master já autenticou senha e 2FA para obter uma sessão completa.
  // A criação de Admin exige confirmação explícita na interface, não um novo TOTP a cada ação.
  const id='u-'+randomUUID();
  const hash=await bcrypt.hash(password,12);
  try {
    await db.transaction(async tx=>{
      if(await tx.prepare('SELECT 1 FROM users WHERE lower(email)=?').get(cleanEmail)){
        const conflict=new Error('E-mail já cadastrado.');conflict.status=409;throw conflict;
      }
      if(team_id){
        const team=await tx.prepare('SELECT id FROM teams WHERE id=? AND is_active=1').get(team_id);
        if(!team){const err=new Error('Equipe inexistente ou inativa.');err.status=400;throw err;}
        if(!await managesTeam(tx,req.user,team_id)){
          const err=new Error('Equipe fora do seu escopo.');err.status=403;throw err;
        }
      }
      const resolvedDept=role==='admin' ? (admin_area==='ti'?'Tecnologia da Informação':'Comercial') : (department?.trim()||null);
      await tx.prepare(`INSERT INTO users
        (id,name,email,password,role,position,avatar,is_active,must_change_password,
         force_2fa_setup,force_2fa_reason,admission_status,department)
        VALUES(?,?,?,?,?,?,?,1,1,1,'required','active',?)`)
        .run(id,cleanName,cleanEmail,hash,role,position?.trim()||null,
          cleanName.split(/\s+/).slice(0,2).map(part=>part[0]).join('').toUpperCase(),resolvedDept);
      await ensureExtension(tx,id);
      if(team_id){
        await tx.prepare(`INSERT INTO team_members(team_id,user_id,membership_role,added_by,added_at) VALUES(?,?,?,?,?)`)
          .run(team_id,id,['manager','admin'].includes(role)?'leader':'member',req.user.id,new Date().toISOString());
      }
      if(role==='manager') await tx.prepare(`INSERT OR IGNORE INTO leader_scope_state(user_id,is_scoped,configured_by,configured_at) VALUES(?,1,?,?)`)
        .run(id,req.user.id,new Date().toISOString());
      if(role==='admin') {
        // Both administrative areas are scoped to explicitly assigned teams.
        // The Gemini capability is exclusive to IT; global policies stay Master-only.
        await tx.prepare(`INSERT INTO admin_capabilities
          (user_id,configure_ai,manage_users,manage_tasks,manage_teams,view_metrics,assigned_by,updated_at)
          VALUES(?,?,?,?,?,?,?,?)`)
          .run(id,admin_area==='ti'?1:0,1,1,1,1,req.user.id,new Date().toISOString());
      }
      await recordAudit(tx,{actorUserId:req.user.id,action:'users.internal.created',targetType:'user',targetId:id,
        outcome:'success',details:{role,team_assigned:!!team_id,admin_area:role==='admin'?admin_area:undefined,temporary_password:true}});
    });
  } catch(error){
    if(error.code==='SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({error:'E-mail já cadastrado.'});
    throw error;
  }
  const created=await db.prepare('SELECT id,name,email,role,position,department,avatar,is_active FROM users WHERE id=?').get(id);
  res.set('Cache-Control','no-store');
  res.status(201).json({user:created,...(generated?{temporary_password:password}:{}),must_change_password:true});
});

const toggleUser = wrap(async (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'Você não pode alterar o próprio acesso.' });
  const user = await db.prepare('SELECT id,role,is_active FROM users WHERE id=?').get(req.params.id);
  if (!user || !await canManageUser(db, req.user, req.params.id)) return res.status(404).json({ error: 'Colaborador não encontrado.' });
  if (user.role === ROLES.ADMIN_MASTER) return res.status(400).json({ error: 'Use a administração protegida para alterar um Admin Master.' });
  if (!isAdminMaster(req.user) && ![ROLES.EMPLOYEE,ROLES.GUEST].includes(user.role)) {
    return res.status(400).json({ error: 'Somente Admin Master pode alterar o acesso de líderes.' });
  }
  await db.transaction(async tx => {
    await tx.prepare('UPDATE users SET is_active=? WHERE id=?').run(user.is_active ? 0 : 1, user.id);
    if (user.is_active) await tx.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(user.id);
  });
  res.json({ message: user.is_active ? 'Colaborador desativado.' : 'Colaborador ativado.' });
});

// Dados profissionais e vínculo: nunca alteram o papel/estado de acesso ou segredos.
// Um gestor/admin delegado somente modifica funcionários de sua equipe.
const updateWorkProfile = wrap(async(req,res)=>{
  const keys=Object.keys(req.body||{});
  if(!keys.length || keys.some(key=>!['position','department','team_id'].includes(key)))
    return res.status(400).json({error:'Somente cargo profissional, departamento e equipe podem ser alterados.'});
  if(req.params.id===req.user.id) return res.status(400).json({error:'Você não pode alterar seus próprios vínculos.'});
  const changed=await db.transaction(async tx=>{
    const target=await tx.prepare('SELECT id,role,position,department,admission_status FROM users WHERE id=?').get(req.params.id);
    if(!target || target.admission_status!=='active') return {status:404,error:'Colaborador não encontrado.'};
    if(target.role===ROLES.ADMIN_MASTER) return {status:403,error:'O Admin Master não pode ser editado por esta opção.'};
    // Admins autorizados podem vincular a uma equipe que lideram funcionários
    // que ainda não pertencem a nenhuma equipe ativa. Outros departamentos
    // permanecem protegidos.
    let canAdopt=false;
    if (!isAdminMaster(req.user) && req.body.team_id && isAdmin(req.user) &&
        hasPermission(req.user,PERMISSIONS.MANAGE_USERS) && await managesTeam(tx,req.user,req.body.team_id)) {
      const current=await tx.prepare(`SELECT 1 FROM team_members tm JOIN teams t
        ON t.id=tm.team_id AND t.is_active=1 WHERE tm.user_id=? LIMIT 1`).get(target.id);
      canAdopt=!current;
    }
    if(!isAdminMaster(req.user) && (![ROLES.EMPLOYEE,ROLES.GUEST].includes(target.role) ||
       (!await canManageUser(tx,req.user,target.id) && !canAdopt)))
      return {status:403,error:'Colaborador fora da sua equipe ou cargo protegido.'};
    const position=req.body.position===undefined?target.position:req.body.position;
    const department=req.body.department===undefined?target.department:req.body.department;
    if((position!=null&&(typeof position!=='string'||position.length>120))||
       (department!=null&&(typeof department!=='string'||department.length>120)))
      return {status:400,error:'Função ou departamento inválido.'};
    if(req.body.team_id!==undefined){
      const teamId=req.body.team_id;
      if(typeof teamId!=='string'||!teamId.length || teamId.length>100) return {status:400,error:'Equipe inválida.'};
      const team=await tx.prepare('SELECT id FROM teams WHERE id=? AND is_active=1').get(teamId);
      if(!team) return {status:400,error:'Equipe não está ativa.'};
      if(!await managesTeam(tx,req.user,teamId)) return {status:403,error:'Equipe fora do seu escopo.'};
      const membershipRole=target.role===ROLES.MANAGER||target.role===ROLES.ADMIN?'leader':'member';
      await tx.prepare(`INSERT INTO team_members(team_id,user_id,membership_role,added_by,added_at)
        VALUES(?,?,?,?,?) ON CONFLICT(team_id,user_id) DO UPDATE SET
          membership_role=CASE WHEN excluded.membership_role='leader' THEN 'leader' ELSE team_members.membership_role END,
          added_by=excluded.added_by, added_at=excluded.added_at`)
        .run(teamId,target.id,membershipRole,req.user.id,new Date().toISOString());
    }
    await tx.prepare('UPDATE users SET position=?,department=? WHERE id=?')
      .run(typeof position==='string'?position.trim():null,typeof department==='string'?department.trim():null,target.id);
    const {recordAudit}=require('../services/audit');
    await recordAudit(tx,{actorUserId:req.user.id,action:'users.work_profile.update',targetType:'user',targetId:target.id,
      outcome:'success',details:{team_assigned:!!req.body.team_id}});
    return {status:200,id:target.id};
  });
  if(changed.status!==200) return res.status(changed.status).json({error:changed.error});
  const updated=await db.prepare('SELECT id,name,email,role,position,department,is_active FROM users WHERE id=?').get(changed.id);
  res.json(updated);
});

module.exports = { availableTeams, listUsers, getUser, createUser, toggleUser, updateWorkProfile, generateTemporaryPassword };
