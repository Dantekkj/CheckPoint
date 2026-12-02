'use strict';
const { randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const db = require('../database');
const { recordAudit } = require('../services/audit');
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
async function registrationTeams(req,res,next) {
  try {
    const rows = await db.prepare("SELECT id,name FROM teams WHERE is_active=1 ORDER BY name LIMIT 100").all();
    res.json({ teams:rows });
  } catch(error) { next(error); }
}
async function register(req,res,next) {
  try {
    const { name,email,password,requested_team_id } = req.body || {};
    // Enforce an explicit allowlist; especially reject any attempt to self-assign access.
    const disallowed = Object.keys(req.body||{}).filter(k=>!['name','email','password','requested_team_id'].includes(k));
    if (disallowed.length) return res.status(400).json({ error:'Cargo e permissões são atribuídos exclusivamente após aprovação.' });
    if (typeof name!=='string' || name.trim().length<2 || name.length>120 ||
        typeof email!=='string' || email.length>254 || !emailPattern.test(email.trim()) ||
        typeof password!=='string' || password.length<8 || Buffer.byteLength(password,'utf8')>72 ||
        (requested_team_id != null && (typeof requested_team_id !== 'string' || requested_team_id.length>100))) {
      return res.status(400).json({error:'Informe nome, e-mail válido e senha de 8 a 72 bytes.'});
    }
    if (requested_team_id) {
      const team=await db.prepare('SELECT id FROM teams WHERE id=? AND is_active=1').get(requested_team_id);
      if(!team) return res.status(400).json({error:'Equipe solicitada indisponível.'});
    }
    const hash=await bcrypt.hash(password,12);
    const id=`u-${randomUUID()}`;
    try {
      await db.transaction(async tx=>{
        await tx.prepare(`INSERT INTO users
          (id,name,email,password,role,is_active,admission_status,admission_requested_at,requested_team_id,force_2fa_setup,force_2fa_reason)
          VALUES(?,?,?,?,'employee',0,'pending',?,?,1,'required')`).run(
            id,name.trim(),email.trim().toLowerCase(),hash,new Date().toISOString(),requested_team_id||null);
        await recordAudit(tx,{actorUserId:id,action:'access.requested',targetType:'user',targetId:id,outcome:'success'});
      });
    } catch(error) {
      if (/UNIQUE/i.test(error.message)) return res.status(409).json({error:'Já existe uma solicitação ou conta para este e-mail.'});
      throw error;
    }
    res.status(202).json({status:'pending',message:'Solicitação enviada. Aguarde aprovação de um responsável.'});
  } catch(error) {next(error);}
}
module.exports={register,registrationTeams};
