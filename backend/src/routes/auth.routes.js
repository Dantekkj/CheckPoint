const express = require('express');
const router = express.Router();
const { login, completeLogin2FA, updateProfile,uploadAvatarFile,uploadAvatar,getAvatar, getMe, logout, logoutEverywhere, changePassword, reauthenticate, twoFactorStatus, setup2FA, verify2FA, regenerateRecoveryCodes, disable2FA } = require('../controllers/auth.controller');
const { requireAuth, requireRecentStepUp } = require('../middlewares/auth.middleware');
const { register, registrationTeams } = require('../controllers/registration.controller');
const { rateLimit } = require('../middlewares/security.middleware');

router.post('/register',rateLimit({max:5,windowMs:15*60*1000}),
  (req,res,next)=>process.env.CHECKPOINT_PUBLIC_REGISTRATION==='1' ? next() : res.status(403).json({
    code:'INVITATION_ONLY',error:'O cadastro é realizado pelo administrador na área Usuários.'
  }),register);
router.get('/registration-teams',rateLimit({max:20,windowMs:15*60*1000}),
  (req,res,next)=>process.env.CHECKPOINT_PUBLIC_REGISTRATION==='1' ? next() : res.status(404).json({error:'Cadastro público desativado.'}),registrationTeams);
router.post('/login',rateLimit({max:12,windowMs:15*60*1000}),login);
router.post('/2fa/login',requireAuth,rateLimit({max:12,windowMs:15*60*1000,key:req=>req.user.id}),completeLogin2FA);
router.get('/me', requireAuth, getMe);
router.patch('/profile',requireAuth,updateProfile);
router.post('/avatar',requireAuth,rateLimit({max:10,windowMs:60*60*1000,key:req=>req.user.id}),uploadAvatarFile,uploadAvatar);
router.get('/avatar',requireAuth,getAvatar);
router.post('/logout', requireAuth, logout);
router.post('/logout-all',requireAuth,logoutEverywhere);
router.patch('/change-password', requireAuth, changePassword);
router.post('/reauthenticate', requireAuth, rateLimit({ max: 8, windowMs: 15 * 60 * 1000, key: req => req.user.id }), reauthenticate);
router.get('/2fa/status', requireAuth, twoFactorStatus);
// A janela de autenticação parcial deve durar o mesmo que o QR pendente (20min).
// Reabrir o QR no mesmo celular não deve esgotar a cota após alguns reloads.
// A verificação TOTP mantém seu limite próprio (10 chamadas / 8 tentativas no desafio).
router.post('/2fa/setup', requireAuth,
  rateLimit({ max: 25, windowMs: 15 * 60 * 1000, key: req => req.user.id }),
  requireRecentStepUp({ maxAgeMs: 20 * 60 * 1000, secondFactor: false }), setup2FA);
router.post('/2fa/verify', requireAuth,
  rateLimit({ max: 10, windowMs: 15 * 60 * 1000, key: req => req.user.id }),
  requireRecentStepUp({ maxAgeMs: 20 * 60 * 1000, secondFactor: false }), verify2FA);
router.post('/2fa/recovery/regenerate', requireAuth,
  rateLimit({ max: 4, windowMs: 15 * 60 * 1000, key: req => req.user.id }),
  requireRecentStepUp({ maxAgeMs: 10 * 60 * 1000, secondFactor: true }), regenerateRecoveryCodes);
router.post('/2fa/disable', requireAuth,
  rateLimit({ max: 6, windowMs: 15 * 60 * 1000, key: req => req.user.id }), disable2FA);

module.exports = router;
