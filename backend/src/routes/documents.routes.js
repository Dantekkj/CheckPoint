// Rotas de documentos

const router = require('express').Router();
const { requireAuth } = require('../middlewares/auth.middleware');
const ctrl = require('../controllers/documents.controller');
const { asyncRoute } = require('../services/validation');
const { rateLimit } = require('../middlewares/security.middleware');

router.use(requireAuth);
router.get('/', asyncRoute(ctrl.listDocuments));
router.post('/', rateLimit({max:30,key:req=>req.user.id}), ctrl.upload.single('file'), asyncRoute(ctrl.createDocument));
router.get('/:id', asyncRoute(ctrl.getDocument));
router.patch('/:id/sign', asyncRoute(ctrl.signDocument));
router.patch('/:id/reject', asyncRoute(ctrl.rejectDocument));
router.get('/:id/download', asyncRoute(ctrl.downloadDocument));
router.get('/:id/preview', asyncRoute(ctrl.downloadDocument));

module.exports = router;
