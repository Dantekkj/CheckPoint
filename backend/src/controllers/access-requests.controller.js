'use strict';
const { ensureExtension } = require('../services/extension-numbers');
const { randomUUID }=require('node:crypto');
const db=require('../database');
const { isAdminMaster,isAdmin,isManager,hasPermission,PERMISSIONS,managesTeam }=require('../services/authorization');
const { recordAudit }=require('../services/audit');
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);

// Managers only see requests explicitly directed to teams they lead.
async function canReview(connection,actor,record){
  if(isAdminMaster(actor))return true;
  if(!isManager(actor)||!record.requested_team_id)return false;
  if(isAdmin(actor)&&!hasPermission(actor,PERMISSIONS.MANAGE_USERS))return false;
  return managesTeam(connection,actor,record.requested_team_id);
}
const list=wrap(async(req,res)=>{
  if(!isManager(req.user)||(isAdmin(req.user)&&!hasPermission(req.user,PERMISSIONS.MANAGE_USERS))) {
    return res.status(403).json({error:'Sem acesso às solicitações.'});
  }
  const status=req.query.status==='all'?null:'pending';
  const filter=status ? "= 'pending'" : "IN ('pending','rejected','active')";
  const requests=await db.prepare(`SELECT id,name,email,admission_status,admission_requested_at,
    admission_reviewed_at,requested_team_id,department,role FROM users
    WHERE admission_status ${filter}
      AND admission_requested_at IS NOT NULL ORDER BY admission_requested_at DESC LIMIT 300`).all();
  const visible=[];
  for(const item of requests) if(await canReview(db,req.user,item))visible.push(item);
  res.json({requests:visible});
});
const decide=wrap(async(req,res)=>{
  const { decision,role='employee',team_id,department }=req.body||{};
  if(!['approve','reject'].includes(decision)||!['employee','manager'].includes(role)||
    (department!=null&&(typeof department!=='string'||department.length>120))){
    return res.status(400).json({error:'Decisão, cargo ou departamento inválido.'});
  }
  if(decision==='approve'&&(!team_id||typeof team_id!=='string'))
    return res.status(400).json({error:'Selecione uma equipe antes da aprovação.'});
  if(!isManager(req.user)||(isAdmin(req.user)&&!hasPermission(req.user,PERMISSIONS.MANAGE_USERS)))
    return res.status(403).json({error:'Sem permissão para analisar solicitações.'});
  if(role==='manager'&&!isAdminMaster(req.user)&&!(isAdmin(req.user)&&hasPermission(req.user,PERMISSIONS.MANAGE_USERS)))
    return res.status(403).json({error:'Gestores não podem promover outros gestores.'});
  const result=await db.transaction(async tx=>{
    const target=await tx.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
    if(!target||target.admission_status!=='pending')return {status:409,error:'Solicitação inexistente ou já analisada.'};
    if(!await canReview(tx,req.user,target))return {status:403,error:'Solicitação fora do seu escopo.'};
    if(decision==='approve'){
      const team=await tx.prepare('SELECT id FROM teams WHERE id=? AND is_active=1').get(team_id);
      if(!team)return {status:400,error:'A equipe selecionada não está ativa.'};
      // A manager may only assign members to a team they already lead.
      if(!await managesTeam(tx,req.user,team.id))return {status:403,error:'Você não pode administrar esta equipe.'};
      await tx.prepare(`UPDATE users SET admission_status='active',is_active=1,role=?,department=?,
        admission_reviewed_by=?,admission_reviewed_at=?,force_2fa_setup=1,force_2fa_reason='required' WHERE id=?`)
        .run(role,department?.trim()||null,req.user.id,new Date().toISOString(),target.id);
      await tx.prepare(`INSERT INTO team_members(team_id,user_id,membership_role,added_by,added_at)
        VALUES(?,?,?,?,?)`).run(team.id,target.id,role==='manager'?'leader':'member',req.user.id,new Date().toISOString());
      if(role==='manager') await tx.prepare(`INSERT OR IGNORE INTO leader_scope_state(user_id,is_scoped,configured_by,configured_at) VALUES(?,1,?,?)`).run(target.id,req.user.id,new Date().toISOString());
      await ensureExtension(tx,target.id);
    } else {
      await tx.prepare(`UPDATE users SET admission_status='rejected',is_active=0,
        admission_reviewed_by=?,admission_reviewed_at=? WHERE id=?`)
        .run(req.user.id,new Date().toISOString(),target.id);
    }
    await tx.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(target.id);
    await recordAudit(tx,{actorUserId:req.user.id,action:`access.${decision==='approve'?'approved':'rejected'}`,
      targetType:'user',targetId:target.id,outcome:'success',details:{role:decision==='approve'?role:undefined,
        team_id:decision==='approve'?team_id:undefined}});
    return {status:200,message:decision==='approve'?'Acesso aprovado. O usuário deverá configurar o 2FA.':'Solicitação rejeitada.'};
  });
  res.status(result.status).json(result);
});
module.exports={list,decide,canReview};
