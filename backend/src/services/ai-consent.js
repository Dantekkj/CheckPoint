'use strict';
const db=require('../database');
const {resolveAiConfig}=require('./ai');
// Para alterar materialmente finalidade/uso dos dados, atualizar a versão:
// usuários existentes deverão aprovar novamente a nova divulgação.
const CONSENT_VERSION='cosmos-gemini-privacy-2026-11-v1';
const DESCRIPTION='O texto solicitado e, no caso do ditado, o áudio serão enviados ao provedor de IA configurado para processamento. Não envie dados confidenciais. O conteúdo da tarefa ou evento é revisado antes de ser salvo.';

async function statusFor(userId,connection=db){
  const config=await resolveAiConfig('assistant',connection);
  const provider=config.provider||'gemini';
  const record=await connection.prepare('SELECT consent_version,provider,accepted_at FROM ai_user_consents WHERE user_id=?').get(userId);
  return {approved:!!record&&record.provider===provider&&record.consent_version===CONSENT_VERSION,
    consent_version:CONSENT_VERSION,provider,accepted_at:record?.accepted_at||null,disclosure:DESCRIPTION};
}
async function accept(userId,connection=db){
  const state=await statusFor(userId,connection);
  const now=new Date().toISOString();
  await connection.prepare(`INSERT INTO ai_user_consents(user_id,consent_version,provider,accepted_at)
    VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET consent_version=excluded.consent_version,
      provider=excluded.provider,accepted_at=excluded.accepted_at`).run(userId,CONSENT_VERSION,state.provider,now);
  return {...state,approved:true,accepted_at:now};
}
async function revoke(userId,connection=db){
  await connection.prepare('DELETE FROM ai_user_consents WHERE user_id=?').run(userId);
}
async function requireConsent(req,res,next){
  try{
    const state=await statusFor(req.user.id);
    if(!state.approved)return res.status(403).json({code:'AI_CONSENT_REQUIRED',error:'Autorize uma vez o envio de dados ao provedor de IA nas configurações de privacidade.'});
    next();
  }catch(err){next(err);}
}
module.exports={CONSENT_VERSION,DESCRIPTION,statusFor,accept,revoke,requireConsent};
