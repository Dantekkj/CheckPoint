const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/tasks.controller');
const { requireAuth, requireRole } = require('../middlewares/auth.middleware');

router.use(requireAuth);

router.use((req, res, next) => {
  console.log(`[TASKS ROUTE LOG] ${req.method} ${req.path} - User:`, req.user);
  next();
});

router.get('/',          ctrl.listTasks);
router.get('/stats',     ctrl.getTaskStats);
router.get('/:id',       ctrl.getTask);

router.post('/',         requireRole('leader'), ctrl.createTask);
router.patch('/:id',     ctrl.updateTask);   // líder e membro (com restrições internas)
router.delete('/:id',    requireRole('leader'), ctrl.deleteTask);

router.post('/:id/comments', ctrl.addComment);

module.exports = router;
