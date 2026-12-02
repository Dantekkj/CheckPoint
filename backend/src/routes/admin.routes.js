'use strict';

const router = require('express').Router();
const ctrl = require('../controllers/admin.controller');
const { requireAuth, requirePermission, requireRecentStepUp } = require('../middlewares/auth.middleware');
const { rateLimit } = require('../middlewares/security.middleware');
const { PERMISSIONS } = require('../services/authorization');

router.use(requireAuth);
router.get('/overview', requirePermission(PERMISSIONS.ADMIN_ORGANIZATION),ctrl.overview);

const sensitive = [
  rateLimit({ max: 40, windowMs: 15 * 60 * 1000, key: req => req.user.id }),
  requireRecentStepUp({ maxAgeMs: 10 * 60 * 1000, secondFactor: true }),
];

router.patch('/users/:id/role', requirePermission(PERMISSIONS.ADMIN_ORGANIZATION), ...sensitive, ctrl.updateRole);
router.patch('/users/:id/status', requirePermission(PERMISSIONS.ADMIN_ORGANIZATION), ctrl.updateStatus);
router.delete('/users/:id',requirePermission(PERMISSIONS.ADMIN_ORGANIZATION),...sensitive,ctrl.archiveUser);
router.post('/users/:id/password/reset',requirePermission(PERMISSIONS.MANAGE_USERS),...sensitive,ctrl.resetUserPassword);
router.post('/users/:id/2fa/reset', requirePermission(PERMISSIONS.MANAGE_USERS),...sensitive, ctrl.resetTwoFactor);
router.post('/teams', requirePermission(PERMISSIONS.MANAGE_TEAMS), ctrl.createTeam);
router.patch('/teams/:id', requirePermission(PERMISSIONS.MANAGE_TEAMS), ctrl.updateTeam);
router.put('/teams/:teamId/members/:userId', requirePermission(PERMISSIONS.MANAGE_TEAMS), ctrl.assignTeamMember);
router.delete('/teams/:teamId/members/:userId', requirePermission(PERMISSIONS.MANAGE_TEAMS), ctrl.removeTeamMember);
router.patch('/policies', requirePermission(PERMISSIONS.ADMIN_ORGANIZATION), ...sensitive, ctrl.updatePolicies);
router.get('/ai',requirePermission(PERMISSIONS.CONFIGURE_AI),ctrl.getAiConfig);
router.patch('/ai',requirePermission(PERMISSIONS.CONFIGURE_AI),ctrl.updateAiConfig);
router.post('/ai/models',requirePermission(PERMISSIONS.CONFIGURE_AI),rateLimit({max:15,windowMs:15*60000,key:req=>req.user.id}),ctrl.fetchAiModels);
router.post('/ai/test',requirePermission(PERMISSIONS.CONFIGURE_AI),ctrl.testAiConnection);

router.patch('/users/:id/admin-capabilities',requirePermission(PERMISSIONS.ADMIN_ORGANIZATION),...sensitive,ctrl.updateAdminCapabilities);
module.exports = router;
