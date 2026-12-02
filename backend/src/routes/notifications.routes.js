'use strict';
const router = require('express').Router();
const db = require('../database');
const { requireAuth } = require('../middlewares/auth.middleware');
const { asyncRoute, fail } = require('../services/validation');
const { remindUpcoming } = require('../services/notifications');
router.use(requireAuth);
router.get('/', asyncRoute(async (req, res) => {
  await remindUpcoming(req.user);
  const notifications = await db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').all(req.user.id);
  const count = await db.prepare('SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND is_read = 0').get(req.user.id);
  res.json({ notifications, unread_count: count.count });
}));
router.patch('/read-all', asyncRoute(async (req, res) => {
  await db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
  res.json({ success: true });
}));
router.patch('/:id/read', asyncRoute(async (req, res) => {
  const changed = await db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  if (!changed.changes) fail('Notificação não encontrada.', 404);
  res.json({ success: true });
}));
module.exports = router;
