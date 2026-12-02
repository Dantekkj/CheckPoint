const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/performance.controller');
const { requireAuth, requireRole } = require('../middlewares/auth.middleware');

router.use(requireAuth);

router.get('/',          ctrl.listPerformance);
router.get('/ranking',   ctrl.getRanking);
router.get('/summary',   ctrl.getSummary);
router.post('/',         requireRole('leader'), ctrl.upsertPerformance);

module.exports = router;
