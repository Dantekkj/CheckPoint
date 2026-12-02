const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/users.controller');
const { requireAuth, requireRole } = require('../middlewares/auth.middleware');

// Todas as rotas precisam de autenticação
router.use(requireAuth);

router.get('/',     ctrl.listUsers);
router.get('/:id',  ctrl.getUser);

// Apenas o líder pode criar, editar e desativar membros
router.post('/',    requireRole('leader'), ctrl.createUser);
router.patch('/:id',requireRole('leader'), ctrl.updateUser);
router.delete('/:id',requireRole('leader'),ctrl.deactivateUser);

module.exports = router;
