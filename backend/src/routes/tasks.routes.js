// Rotas de tarefas — Duplo Check-In

const router = require('express').Router();
const { requireAuth, requirePermission } = require('../middlewares/auth.middleware');
const { PERMISSIONS } = require('../services/authorization');
const ctrl = require('../controllers/tasks.controller');
const {upload}=require('../services/files');

// Leitura: todos os autenticados
router.get('/',                    requireAuth, ctrl.listTasks);
router.get('/stats',               requireAuth, ctrl.getTaskStats);
router.get('/activity',            requireAuth, ctrl.getActivity);
router.get('/pending-validation',  requireAuth, ctrl.listPendingValidation);
router.get('/:id',                 requireAuth, ctrl.getTask);

// Criação e edição: somente líder
router.post('/',     requireAuth, upload.single('audio'), ctrl.createTask);
router.patch('/:id', requireAuth, upload.single('audio'), ctrl.updateTask);
router.delete('/:id',requireAuth, ctrl.deleteTask);

// Check-ins: qualquer membro autenticado (a lógica de quem pode agir fica no controller)
router.post('/:id/executor-checkin',  requireAuth, ctrl.executorCheckIn);
router.post('/:id/validator-checkin', requireAuth, ctrl.validatorCheckIn);
router.post('/:id/final-checkin', requireAuth, ctrl.finalCheckIn);

// Comentários
router.post('/:id/comments', requireAuth, ctrl.addComment);
router.post('/:id/attachments', requireAuth, upload.single('file'), ctrl.uploadCommentAttachment);
router.get('/:id/attachments/:attachmentId',requireAuth,ctrl.downloadCommentAttachment);

module.exports = router;
