'use strict';
const router = require('express').Router();
const db = require('../database');
const { requireAuth } = require('../middlewares/auth.middleware');
const { asyncRoute, text } = require('../services/validation');
const { taskScope, requestScope, userScope } = require('../services/authorization');
router.use(requireAuth);
router.get('/', asyncRoute(async (req, res) => {
  const q = text(req.query.q, 'Busca', 150);
  if (q.length < 2) return res.json({ tasks: [], requests: [], users: [], documents: [] });
  const like = `%${q.replace(/[\\%_]/g, character => '\\' + character)}%`;
  const taskAccess = taskScope(req.user, 'tasks');
  const requestAccess = requestScope(req.user, 'requests');
  const peopleAccess = userScope(req.user, 'users');
  const tasks = await db.prepare(`SELECT id,title,status,priority,due_date FROM tasks WHERE
    (title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')
    AND ${taskAccess.sql} LIMIT 12`).all(like, like, ...taskAccess.params);
  const requests = await db.prepare(`SELECT id,title,status,priority FROM requests WHERE
    (title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')
    AND ${requestAccess.sql} LIMIT 12`).all(like, like, ...requestAccess.params);
  const users = await db.prepare(`SELECT id,name,role,position,avatar FROM users WHERE is_active=1
    AND (name LIKE ? ESCAPE '\\' OR position LIKE ? ESCAPE '\\') AND ${peopleAccess.sql} LIMIT 12`).all(like, like, ...peopleAccess.params);
  const documents = await db.prepare(`SELECT id,title,status,file_name FROM documents
    WHERE (sender_id=? OR recipient_id=?) AND (title LIKE ? ESCAPE '\\' OR file_name LIKE ? ESCAPE '\\') LIMIT 12`)
    .all(req.user.id, req.user.id, like, like);
  res.json({ tasks, requests, users, documents });
}));
module.exports = router;
