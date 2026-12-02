'use strict';
const router = require('express').Router();
const db = require('../database');
const { requireAuth } = require('../middlewares/auth.middleware');
const { getPreferences } = require('../services/notifications');
const { asyncRoute, fail } = require('../services/validation');
router.use(requireAuth);
router.get('/', asyncRoute(async (req, res) => res.json(await getPreferences(req.user.id))));
router.patch('/', asyncRoute(async (req, res) => {
  const allowed = ['theme', 'effects', 'focus', 'highContrast', 'largeText', 'notifications', 'sidebarCollapsed'];
  if (!req.body || Object.keys(req.body).some(key => !allowed.includes(key))) fail('Preferência desconhecida.');
  const prefs = { ...await getPreferences(req.user.id), ...req.body };
  if (prefs.theme != null && !['system', 'dark', 'light'].includes(prefs.theme)) fail('Tema inválido.');
  if (prefs.effects != null && !['full', 'reduced', 'off'].includes(prefs.effects)) fail('Animação inválida.');
  for (const key of ['focus', 'highContrast', 'largeText', 'sidebarCollapsed']) if (prefs[key] != null && typeof prefs[key] !== 'boolean') fail('Preferência inválida.');
  if (prefs.notifications != null && typeof prefs.notifications !== 'boolean') {
    if (!prefs.notifications || typeof prefs.notifications !== 'object' || Array.isArray(prefs.notifications)) fail('Notificações inválidas.');
    if (Object.entries(prefs.notifications).some(([k, v]) => !['tasks','requests','documents','messages'].includes(k) || typeof v !== 'boolean')) fail('Notificações inválidas.');
  }
  await db.prepare(`INSERT INTO user_preferences(user_id,preferences,updated_at) VALUES(?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET preferences=excluded.preferences,updated_at=excluded.updated_at`)
    .run(req.user.id, JSON.stringify(prefs), new Date().toISOString());
  res.json(prefs);
}));
module.exports = router;
