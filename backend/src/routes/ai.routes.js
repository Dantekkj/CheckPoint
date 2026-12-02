'use strict';
const router = require('express').Router();
const db = require('../database');
const { requireAuth } = require('../middlewares/auth.middleware');
const { rateLimit } = require('../middlewares/security.middleware');
const { asyncRoute, text, fail } = require('../services/validation');
const { upload, validateFile } = require('../services/files');
const ai = require('../services/ai');
const aiTools = require('../services/ai-tools');
const consentService=require('../services/ai-consent');
const {draftFromText}=require('../services/ai-drafts');
const {userScope}=require('../services/authorization');

router.use(requireAuth);
router.get('/status', asyncRoute(async (req, res) => res.json(await ai.status())));
router.get('/consent',asyncRoute(async(req,res)=>res.json(await consentService.statusFor(req.user.id))));
router.post('/consent',asyncRoute(async(req,res)=>{
  if(req.body?.accept!==true)fail('Confirme explicitamente a autorização para utilizar a IA.');
  res.json(await consentService.accept(req.user.id));
}));
router.delete('/consent',asyncRoute(async(req,res)=>{await consentService.revoke(req.user.id);res.json({approved:false});}));
router.use(rateLimit({ max: 30, windowMs: 3600000, key: req => req.user.id }));

router.post('/assistant/chat', consentService.requireConsent, asyncRoute(async (req, res) => {
  const messages = Array.isArray(req.body.messages) ? req.body.messages.slice(-10) : [];
  if (!messages.length || messages.some(m => !['user','assistant'].includes(m?.role) || typeof m?.content !== 'string' || m.content.length > 4000)) {
    fail('Histórico de mensagens inválido ou muito extenso.');
  }
  const result = await aiTools.chatWithAssistant(req.user, messages, {
    sessionId: req.sessionId,
    broadcast: (event, recipients) => req.app.locals.broadcast?.(event, recipients),
  });
  res.json(result);
}));

router.post('/assistant/confirm', consentService.requireConsent, asyncRoute(async (req, res) => {
  const proposalId = text(req.body.proposal_id, 'Identificador da proposta', 100, true);
  const result = await aiTools.confirmProposal(req.user, proposalId, (event, recipients) => {
    req.app.locals.broadcast?.(event, recipients);
  }, req.sessionId);
  res.json(result);
}));

router.post('/suggest', consentService.requireConsent, asyncRoute(async (req, res) => {
  const input = text(req.body.text, 'Texto da solicitação', 15000, true);
  const scope=userScope(req.user,'u');
  const users = await db.prepare(`SELECT u.id,u.name,u.position,u.role FROM users u WHERE u.is_active=1 AND u.admission_status='active' AND ${scope.sql} ORDER BY u.name LIMIT 30`).all(...scope.params);
  res.json({ suggestion: await ai.suggest(input, users) });
}));
router.post('/transcribe', consentService.requireConsent, upload.single('audio'), asyncRoute(async (req, res) => {
  validateFile(req.file, { allowAudio: true, audioOnly: true });
  res.json({ text: await ai.transcribe(req.file) });
}));
router.post('/draft-audio',consentService.requireConsent,upload.single('audio'),asyncRoute(async(req,res)=>{
  validateFile(req.file,{allowAudio:true,audioOnly:true});
  const kind=req.body?.kind;
  if(!['task','calendar'].includes(kind))fail('Tipo de rascunho inválido.');
  const spoken=await ai.transcribe(req.file);
  if(!spoken||!spoken.trim())fail('Não foi possível reconhecer o áudio. Grave novamente.');
  const context=typeof req.body?.context==='string' ? req.body.context.trim().slice(0,600) : '';
  const content=[context,spoken.trim()].filter(Boolean).join('\n');
  if(content.length>1500)fail('O texto do áudio é muito longo (limite 1500 caracteres).');
  res.json({draft:await draftFromText(req.user,kind,content,req.body?.today_local),transcript:spoken.trim()});
}));

router.post('/draft',consentService.requireConsent,asyncRoute(async(req,res)=>{
  const input=text(req.body?.text,'Descrição para IA',1500,true);
  const kind=req.body?.kind;
  if(!['task','calendar'].includes(kind))fail('Tipo de rascunho inválido.');
  res.json({draft:await draftFromText(req.user,kind,input,req.body?.today_local)});
}));
module.exports = router;
