const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/clients.controller');
const { requireAuth, requireRole } = require('../middlewares/auth.middleware');

router.use(requireAuth);

router.get('/',     ctrl.listClients);
router.get('/:id',  ctrl.getClient);
router.post('/',    requireRole('leader'), ctrl.createClient);
router.patch('/:id',requireRole('leader'), ctrl.updateClient);
router.delete('/:id',requireRole('leader'),ctrl.deleteClient);

module.exports = router;
