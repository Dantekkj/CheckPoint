// Rotas de usuários

const router = require('express').Router();
const { requireAuth, requirePermission } = require('../middlewares/auth.middleware');
const { PERMISSIONS } = require('../services/authorization');
const ctrl = require('../controllers/users.controller');
const approvals = require('../controllers/access-requests.controller');
const { requireRecentStepUp } = require('../middlewares/auth.middleware');
const { rateLimit }=require('../middlewares/security.middleware');

router.get('/access-requests', requireAuth, approvals.list);
router.get('/available-teams',requireAuth,ctrl.availableTeams);
router.post('/access-requests/:id/decision',requireAuth,rateLimit({max:30,windowMs:15*60000,key:req=>req.user.id}),requireRecentStepUp({secondFactor:true}),approvals.decide);
router.get('/',           requireAuth, ctrl.listUsers);
router.get('/:id',        requireAuth, ctrl.getUser);
router.post('/',          requireAuth, requirePermission(PERMISSIONS.MANAGE_USERS), ctrl.createUser);
router.patch('/:id/toggle', requireAuth, requirePermission(PERMISSIONS.MANAGE_USERS), requireRecentStepUp({secondFactor:true}), ctrl.toggleUser);
router.patch('/:id/work-profile', requireAuth, requirePermission(PERMISSIONS.MANAGE_USERS),ctrl.updateWorkProfile);

module.exports = router;
