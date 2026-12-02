// Controle financeiro: pagamentos, Pix simulado, transações e saldo.

const { v4: uuidv4 } = require('uuid');
const db = require('../database');

// ─── PAGAMENTOS ────────────────────────────────────────────────────────────────

// Lista pagamentos. Filtros: ?status=&payee_id=

async function listPayments(req, res) {
  try {
    const { status, payee_id } = req.query;

    const conditions = [];
    const params = [];

    if (status)    { conditions.push('p.status = ?');   params.push(status);   }
    if (payee_id)  { conditions.push('p.payee_id = ?'); params.push(payee_id); }

    // Membro só vê os próprios pagamentos
    if (req.user.role === 'member') {
      conditions.push('p.payee_id = ?');
      params.push(req.user.id);
    }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';

    const payments = await db
      .prepare(
        `SELECT p.*,
                payer.name AS payer_name,
                payee.name AS payee_name,
                payee.avatar AS payee_avatar
         FROM payments p
         JOIN users payer ON p.payer_id = payer.id
         JOIN users payee ON p.payee_id = payee.id
         ${where}
         ORDER BY p.created_at DESC`
      )
      .all(...params);

    res.json(payments);
  } catch (err) {
    console.error('[FINANCE] Erro ao listar pagamentos:', err);
    res.status(500).json({ error: 'Erro ao listar pagamentos' });
  }
}

// Cria um novo pagamento (somente líder).

async function createPayment(req, res) {
  try {
    const { payee_id, amount, method = 'pix', pix_key, reference } = req.body;

    if (!payee_id || !amount) {
      return res.status(400).json({ error: 'Destinatário e valor são obrigatórios.' });
    }

    const payee = await db.prepare('SELECT id, name FROM users WHERE id = ?').get(payee_id);
    if (!payee) {
      return res.status(404).json({ error: 'Destinatário não encontrado.' });
    }

    const id = 'pay-' + uuidv4().slice(0, 8);

    await db.prepare(
      `INSERT INTO payments (id, payer_id, payee_id, amount, method, pix_key, reference, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`
    ).run(id, req.user.id, payee_id, amount, method, pix_key ?? null, reference ?? null);

    res.status(201).json({ id, status: 'pending', amount, payee_name: payee.name });
  } catch (err) {
    console.error('[FINANCE] Erro ao criar pagamento:', err);
    res.status(500).json({ error: 'Erro ao criar pagamento' });
  }
}

// Executa o pagamento via Pix (simulado). Numa integração real, aqui seria chamada a API do banco/PSP.

async function executePixPayment(req, res) {
  try {
    const { id } = req.params;

    const payment = await db.prepare('SELECT * FROM payments WHERE id = ?').get(id);
    if (!payment) {
      return res.status(404).json({ error: 'Pagamento não encontrado.' });
    }
    if (payment.status === 'completed') {
      return res.status(400).json({ error: 'Este pagamento já foi processado.' });
    }

    // --Simulação do Pix--
    // Em produção, aqui ficaria a chamada à API do banco (ex: Efí, Asaas, PJBank).
    // Por enquanto geramos um "end-to-end ID" fictício e marcamos como concluído.
    const e2eId = 'E' + Date.now() + Math.random().toString(36).slice(2, 8).toUpperCase();
    const paidAt = new Date().toISOString();

    await db.prepare(
      `UPDATE payments SET status = 'completed', paid_at = ? WHERE id = ?`
    ).run(paidAt, id);

    // Gera o recibo automaticamente
    const receiptId = 'rec-' + uuidv4().slice(0, 8);
    const receiptNumber = 'REC-' + new Date().getFullYear() + '-' + id.toUpperCase();

    const payee = await db.prepare('SELECT name, email FROM users WHERE id = ?').get(payment.payee_id);
    const payer = await db.prepare('SELECT name FROM users WHERE id = ?').get(payment.payer_id);

    const receiptData = {
      receipt_number: receiptNumber,
      e2e_id: e2eId,
      amount: payment.amount,
      method: 'Pix',
      pix_key: payment.pix_key,
      reference: payment.reference,
      payer: payer.name,
      payee: payee.name,
      payee_email: payee.email,
      issued_at: paidAt,
    };

    await db.prepare(
      `INSERT INTO receipts (id, payment_id, receipt_number, issued_at, data_json)
       VALUES (?, ?, ?, ?, ?)`
    ).run(receiptId, id, receiptNumber, paidAt, JSON.stringify(receiptData));

    // Notifica via WebSocket
    if (req.app.locals.broadcast) {
      req.app.locals.broadcast({ type: 'payment_completed', data: { id, amount: payment.amount, payee: payee.name } });
    }

    res.json({
      message: 'Pagamento Pix realizado com sucesso!',
      e2e_id: e2eId,
      receipt_id: receiptId,
      receipt_number: receiptNumber,
      paid_at: paidAt,
    });
  } catch (err) {
    console.error('[FINANCE] Erro ao executar pagamento:', err);
    res.status(500).json({ error: 'Erro ao executar pagamento' });
  }
}

// Lista receitas e despesas. Filtros: ?type=income|expense&project_id=

async function listTransactions(req, res) {
  try {
    const { type, project_id } = req.query;

    const conditions = [];
    const params = [];

    if (type)       { conditions.push('t.type = ?');       params.push(type);       }
    if (project_id) { conditions.push('t.project_id = ?'); params.push(project_id); }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';

    const transactions = await db
      .prepare(
        `SELECT t.*, p.name AS project_name
         FROM transactions t
         LEFT JOIN projects p ON t.project_id = p.id
         ${where}
         ORDER BY t.date DESC`
      )
      .all(...params);

    res.json(transactions);
  } catch (err) {
    console.error('[FINANCE] Erro ao listar transações:', err);
    res.status(500).json({ error: 'Erro ao listar transações' });
  }
}

// Registra uma nova transação (receita ou despesa).

async function createTransaction(req, res) {
  try {
    const { project_id, type, category, description, amount, date } = req.body;

    if (!type || !description || !amount || !date) {
      return res.status(400).json({ error: 'Tipo, descrição, valor e data são obrigatórios.' });
    }
    if (![' income', 'expense'].includes(type)) {
      return res.status(400).json({ error: 'Tipo deve ser "income" ou "expense".' });
    }

    const id = uuidv4();
    await db.prepare(
      `INSERT INTO transactions (id, project_id, type, category, description, amount, date)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, project_id ?? null, type, category ?? null, description, amount, date);

    res.status(201).json({ id, type, description, amount, date });
  } catch (err) {
    console.error('[FINANCE] Erro ao criar transação:', err);
    res.status(500).json({ error: 'Erro ao criar transação' });
  }
}


// Saldo geral: total de receitas, despesas e saldo líquido. Também retorna o fluxo mensal dos últimos 6 meses para o gráfico.

async function getFinanceSummary(req, res) {
  try {
    // Totais gerais
    const totals = await db
      .prepare(
        `SELECT
           SUM(CASE WHEN type = 'income'  THEN amount ELSE 0 END) AS total_income,
           SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END) AS total_expenses
         FROM transactions`
      )
      .get();

    totals.balance = (totals.total_income || 0) - (totals.total_expenses || 0);

    // Fluxo por mês (últimos 6 meses) — agrupado por mês/ano
    const monthlyFlow = await db
      .prepare(
        `SELECT
           strftime('%Y-%m', date) AS month,
           SUM(CASE WHEN type = 'income'  THEN amount ELSE 0 END) AS income,
           SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END) AS expenses
         FROM transactions
         WHERE date >= date('now', '-6 months')
         GROUP BY month
         ORDER BY month ASC`
      )
      .all();

    res.json({ totals, monthly_flow: monthlyFlow });
  } catch (err) {
    console.error('[FINANCE] Erro ao obter resumo financeiro:', err);
    res.status(500).json({ error: 'Erro ao obter resumo financeiro' });
  }
}

// Retorna os dados de um recibo específico pelo ID do recibo.
async function getReceipt(req, res) {
  try {
    const receipt = await db
      .prepare('SELECT * FROM receipts WHERE id = ?')
      .get(req.params.id);

    if (!receipt) {
      return res.status(404).json({ error: 'Recibo não encontrado.' });
    }

    res.json({ ...receipt, data: JSON.parse(receipt.data_json) });
  } catch (err) {
    console.error('[FINANCE] Erro ao obter recibo:', err);
    res.status(500).json({ error: 'Erro ao obter recibo' });
  }
}

// Retorna o recibo de um pagamento. Se não existir, gera e persiste automaticamente.
async function getReceiptByPayment(req, res) {
  try {
    const { paymentId } = req.params;

    // Busca o pagamento com os dados do pagador e destinatário
    const payment = await db
      .prepare(
        `SELECT p.*,
                payer.name  AS payer_name,
                payee.name  AS payee_name,
                payee.email AS payee_email
         FROM payments p
         JOIN users payer ON p.payer_id = payer.id
         JOIN users payee ON p.payee_id = payee.id
         WHERE p.id = ?`
      )
      .get(paymentId);

    if (!payment) {
      return res.status(404).json({ error: 'Pagamento não encontrado.' });
    }

    if (payment.status !== 'completed') {
      return res.status(400).json({ error: 'Este pagamento ainda não foi concluído.' });
    }

    // Tenta encontrar recibo existente
    let receipt = await db
      .prepare('SELECT * FROM receipts WHERE payment_id = ?')
      .get(paymentId);

    // Se não existir (pagamentos legados/seed), gera e persiste
    if (!receipt) {
      const receiptId     = 'rec-' + uuidv4().slice(0, 8);
      const paidAt        = payment.paid_at || payment.created_at;
      const year          = new Date(paidAt).getFullYear();
      const receiptNumber = `REC-${year}-${paymentId.toUpperCase()}`;

      // Gera um e2e_id determinístico baseado no ID do pagamento
      const seed   = paymentId.replace(/[^a-z0-9]/gi, '').toUpperCase();
      const e2eId  = 'E' + Date.parse(paidAt) + seed.slice(0, 6);

      const receiptData = {
        receipt_number: receiptNumber,
        e2e_id:         e2eId,
        amount:         payment.amount,
        method:         payment.method === 'pix' ? 'Pix' : payment.method,
        pix_key:        payment.pix_key,
        reference:      payment.reference,
        payer:          payment.payer_name,
        payee:          payment.payee_name,
        payee_email:    payment.payee_email,
        issued_at:      paidAt,
      };

      await db
        .prepare(
          `INSERT INTO receipts (id, payment_id, receipt_number, issued_at, data_json)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(receiptId, paymentId, receiptNumber, paidAt, JSON.stringify(receiptData));

      receipt = { id: receiptId, payment_id: paymentId, receipt_number: receiptNumber, issued_at: paidAt, data_json: JSON.stringify(receiptData) };
    }

    res.json({ ...receipt, data: JSON.parse(receipt.data_json) });
  } catch (err) {
    console.error('[FINANCE] Erro ao obter recibo por pagamento:', err);
    res.status(500).json({ error: 'Erro ao obter recibo' });
  }
}


module.exports = {
  listPayments, createPayment, executePixPayment,
  listTransactions, createTransaction, getFinanceSummary,
  getReceipt, getReceiptByPayment,
};
