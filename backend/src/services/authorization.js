'use strict';

const ROLES = Object.freeze({
  GUEST:'guest', EMPLOYEE: 'employee', MANAGER: 'manager', ADMIN: 'admin', ADMIN_MASTER: 'admin_master',
  // Migration compatibility for old business logic that still imports these names.
  MEMBER: 'employee', LEADER: 'manager',
});
const PERMISSIONS = Object.freeze({
  MANAGE_TASKS: 'tasks:manage', VIEW_ALL_WORK: 'work:view_all',
  MANAGE_USERS: 'users:manage', ADMIN_ORGANIZATION: 'organization:admin',
  VIEW_AUDIT: 'audit:view', CONFIGURE_AI: 'ai:configure',
  MANAGE_TEAMS: 'teams:manage', VIEW_METRICS: 'metrics:view',
});
function roleOf(userOrRole) {
  const role = typeof userOrRole === 'string' ? userOrRole : userOrRole?.role;
  return role === 'leader' ? ROLES.MANAGER : role === 'member' ? ROLES.EMPLOYEE : role;
}
function isKnownRole(role) { return ['guest','employee','manager','admin','admin_master'].includes(role); }
function isAdminMaster(user) { return roleOf(user) === ROLES.ADMIN_MASTER; }
function isAdmin(user) { return roleOf(user) === ROLES.ADMIN; }
function isManager(user) { return ['manager','admin','admin_master'].includes(roleOf(user)); }
function canManageWork(user) { return hasPermission(user, PERMISSIONS.MANAGE_TASKS); }
function hasPermission(user, permission) {
  const role = roleOf(user);
  if (role === ROLES.ADMIN_MASTER) return true;
  if (role === ROLES.MANAGER) return [PERMISSIONS.MANAGE_TASKS,PERMISSIONS.VIEW_METRICS].includes(permission);
  if (role !== ROLES.ADMIN) return false;
  const flags = { [PERMISSIONS.CONFIGURE_AI]:'can_configure_ai', [PERMISSIONS.MANAGE_USERS]:'can_manage_users',
    [PERMISSIONS.MANAGE_TEAMS]:'can_manage_teams', [PERMISSIONS.VIEW_METRICS]:'can_view_metrics',
    [PERMISSIONS.MANAGE_TASKS]:'can_manage_tasks' };
  return !!flags[permission] && user?.[flags[permission]] === 1;
}
function roleLabel(role) {
  return ({guest:'Convidado',admin_master:'Admin Master',admin:'Administrador',manager:'Gestor',employee:'Funcionário',leader:'Gestor',member:'Funcionário'})[roleOf(role)] || 'Funcionário';
}
// Scopes require a positive, active team assignment. No global fallback.
function managedUserExistsSql(targetExpression, userPlaceholder='?') {
  return `EXISTS (
    SELECT 1 FROM team_members actor_tm
    JOIN teams managed_team ON managed_team.id=actor_tm.team_id AND managed_team.is_active=1
    JOIN team_members target_tm ON target_tm.team_id=managed_team.id
    WHERE actor_tm.user_id=${userPlaceholder} AND actor_tm.membership_role='leader'
      AND target_tm.user_id=${targetExpression}
  )`;
}
function taskScope(user,alias='t') {
  // Tarefas pessoais aparecem ao dono, à administração e à liderança da equipe.
  // Ainda não entram nos rankings de aprovação de tarefas delegadas.
  if(isAdminMaster(user)||isAdmin(user))return {sql:'1=1',params:[]};
  if(roleOf(user)===ROLES.MANAGER)return {
    sql:`(${alias}.assignee_id=? OR ${alias}.validator_id=? OR ${alias}.final_validator_id=? OR ${managedUserExistsSql(`${alias}.assignee_id`)} OR ${managedUserExistsSql(`${alias}.validator_id`)})`,
    params:[user.id,user.id,user.id,user.id,user.id],
  };
  return {sql:`(${alias}.assignee_id=? OR ${alias}.validator_id=? OR ${alias}.final_validator_id=?)`,params:[user.id,user.id,user.id]};
}
function requestScope(user, alias='r') {
  if (isAdminMaster(user)) return {sql:'1=1',params:[]};
  const participated=`EXISTS(SELECT 1 FROM request_participants rp WHERE rp.request_id=${alias}.id AND rp.user_id=?)`;
  if (canManageWork(user)) return {
    sql:`(${alias}.requester_id=? OR ${alias}.recipient_id=? OR ${participated} OR ${managedUserExistsSql(`${alias}.requester_id`)} OR ${managedUserExistsSql(`${alias}.recipient_id`)})`,
    params:[user.id,user.id,user.id,user.id,user.id],
  };
  return {sql:`(${alias}.requester_id=? OR ${alias}.recipient_id=? OR ${participated})`,params:[user.id,user.id,user.id]};
}
function userScope(user, alias='u', permission=PERMISSIONS.MANAGE_USERS) {
  if (isAdminMaster(user) || (isAdmin(user) && hasPermission(user,PERMISSIONS.MANAGE_USERS))) return {sql:'1=1',params:[]};
  if (hasPermission(user,permission) || roleOf(user)===ROLES.MANAGER) return {sql:`(${alias}.id=? OR ${managedUserExistsSql(`${alias}.id`)})`,params:[user.id,user.id]};
  return {sql:`${alias}.id=?`,params:[user.id]};
}
async function managesTeam(connection, actor, teamId) {
  if (isAdminMaster(actor)) return true;
  if (!teamId || !isManager(actor)) return false;
  const row = await connection.prepare(`SELECT 1 AS found FROM team_members tm JOIN teams t ON t.id=tm.team_id
    WHERE tm.user_id=? AND tm.team_id=? AND tm.membership_role='leader' AND t.is_active=1 LIMIT 1`).get(actor.id,teamId);
  return !!row;
}
async function canManageTeamMember(connection, actor, targetId) {
  if (isAdminMaster(actor)) return true;
  if (!isManager(actor) || !targetId || actor.id === targetId) return false;
  const result=await connection.prepare(`SELECT 1 AS found FROM team_members actor_tm
    JOIN teams t ON t.id=actor_tm.team_id AND t.is_active=1
    JOIN team_members target_tm ON target_tm.team_id=t.id
    WHERE actor_tm.user_id=? AND actor_tm.membership_role='leader' AND target_tm.user_id=? LIMIT 1`).get(actor.id,targetId);
  return !!result;
}
async function canManageUser(connection,actor,targetId) {
  if(!hasPermission(actor,PERMISSIONS.MANAGE_USERS)) return false;
  return canManageTeamMember(connection,actor,targetId);
}
async function canManageWorkUser(connection,actor,targetId) {
  if(!hasPermission(actor,PERMISSIONS.MANAGE_TASKS)) return false;
  // Gestores podem atuar como validadores das tarefas que supervisionam.
  if(actor.id === targetId) return true;
  return canManageTeamMember(connection,actor,targetId);
}
async function canReadTask(connection, user, task) {
  if(task.final_validator_id===user.id)return true;
  if(task.is_personal){
    if(isAdminMaster(user)||isAdmin(user)||task.assignee_id===user.id)return true;
    return roleOf(user)===ROLES.MANAGER && await canManageTeamMember(connection,user,task.assignee_id);
  }
  if (isAdminMaster(user) || isAdmin(user) || task.assignee_id===user.id || task.validator_id===user.id) return true;
  if (!canManageWork(user)) return false;
  return await canManageWorkUser(connection,user,task.assignee_id) || await canManageWorkUser(connection,user,task.validator_id);
}
async function authorizedTaskAudience(connection, task) {
  const recipients=new Set([task.assignee_id,task.validator_id,task.final_validator_id].filter(Boolean));
  const managers=await connection.prepare("SELECT u.id,u.role,COALESCE(ac.manage_users,0) AS can_manage_users, COALESCE(ac.manage_tasks,0) AS can_manage_tasks, COALESCE(ac.configure_ai,0) AS can_configure_ai FROM users u LEFT JOIN admin_capabilities ac ON ac.user_id=u.id WHERE u.role IN ('manager','admin','admin_master') AND u.is_active=1 AND u.admission_status='active'").all();
  for(const manager of managers) if (await canReadTask(connection,manager,task)) recipients.add(manager.id);
  return [...recipients];
}
async function authorizedRequestAudience(connection, request) {
  const recipients=new Set([request.requester_id,request.recipient_id].filter(Boolean));
  const historyParticipants=await connection.prepare('SELECT user_id FROM request_participants WHERE request_id=?').all(request.id);
  for(const person of historyParticipants)recipients.add(person.user_id);
  const managers=await connection.prepare("SELECT u.id,u.role,COALESCE(ac.manage_users,0) AS can_manage_users, COALESCE(ac.manage_tasks,0) AS can_manage_tasks, COALESCE(ac.configure_ai,0) AS can_configure_ai FROM users u LEFT JOIN admin_capabilities ac ON ac.user_id=u.id WHERE u.role IN ('manager','admin','admin_master') AND u.is_active=1 AND u.admission_status='active'").all();
  for(const manager of managers) {
    if(isAdminMaster(manager) || await canManageUser(connection,manager,request.requester_id) || await canManageUser(connection,manager,request.recipient_id) || await canManageWorkUser(connection,manager,request.requester_id) || await canManageWorkUser(connection,manager,request.recipient_id)) recipients.add(manager.id);
  }
  return [...recipients];
}
module.exports={ROLES,PERMISSIONS,roleOf,isKnownRole,isAdminMaster,isAdmin,isManager,hasPermission,canManageWork,roleLabel,
  taskScope,requestScope,userScope,managesTeam,canManageTeamMember,canManageUser,canManageWorkUser,canReadTask,authorizedTaskAudience,authorizedRequestAudience};
