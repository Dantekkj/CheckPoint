const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/projects.controller');
const { requireAuth, requireRole } = require('../middlewares/auth.middleware');

router.use(requireAuth);

router.get('/',               ctrl.listProjects);
router.get('/:id',            ctrl.getProject);
router.get('/:id/burndown',   ctrl.getBurndown);
router.post('/',              requireRole('leader'), ctrl.createProject);
router.patch('/:id',          requireRole('leader'), ctrl.updateProject);

module.exports = router;
