const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/finance.controller');
const { requireAuth, requireRole } = require('../middlewares/auth.middleware');

router.use(requireAuth);

// Pagamentos
router.get('/payments',           ctrl.listPayments);
router.post('/payments',          requireRole('leader'), ctrl.createPayment);
router.post('/payments/:id/pay',  requireRole('leader'), ctrl.executePixPayment);

// Transações (receitas/despesas)
router.get('/transactions',       ctrl.listTransactions);
router.post('/transactions',      requireRole('leader'), ctrl.createTransaction);

// Resumo financeiro geral
router.get('/summary',            ctrl.getFinanceSummary);

// Recibos
router.get('/receipts/:id',                   ctrl.getReceipt);
router.get('/payments/:paymentId/receipt',    ctrl.getReceiptByPayment);

module.exports = router;
