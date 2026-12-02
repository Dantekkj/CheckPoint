// Rotas de ramais e mensagens

const router = require('express').Router();
const { requireAuth } = require('../middlewares/auth.middleware');
const ctrl = require('../controllers/extensions.controller');
const { asyncRoute } = require('../services/validation');
const { rateLimit } = require('../middlewares/security.middleware');
const { upload } = require('../services/files');

router.use(requireAuth);
router.get('/', asyncRoute(ctrl.listExtensions));
router.post('/assign', asyncRoute(ctrl.assignExtension));
// IMPORTANTE: /messages/unread DEVE vir antes de /messages/:partnerId
// Caso contrário, Express captura "unread" como partnerId
router.get('/messages/unread', asyncRoute(ctrl.getUnreadCount));
router.get('/messages', asyncRoute(ctrl.listConversations));
router.get('/messages/:partnerId', asyncRoute(ctrl.getMessages));
router.post('/messages/audio', rateLimit({max:20,key:req=>req.user.id}), upload.single('audio'), asyncRoute(ctrl.sendAudio));
router.get('/messages/:id/audio', asyncRoute(ctrl.getAudio));
router.post('/messages', rateLimit({max:60,key:req=>req.user.id}), asyncRoute(ctrl.sendMessage));
router.put('/messages/:id', asyncRoute(ctrl.editMessage));
router.delete('/messages/:id', asyncRoute(ctrl.deleteMessage));

module.exports = router;

