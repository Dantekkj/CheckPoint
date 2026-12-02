
// Lógica da página financeira: carrega pagamentos, transações, KPIs,
// gráfico de fluxo de caixa e modal de simulação de Pix.

Auth.guard();
Auth.renderHeader();

// Restringe acesso de membros comuns (não deveria chegar aqui pelo HTML, mas garante)
if (!Auth.isLeader()) {
  alert('Acesso negado.');
  window.location.href = 'dashboard.html';
}

const formatCurrency = (val) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);

const formatDate = (dateStr) => {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
};

const badge = (status) => {
  const cfg = {
    pending:   { label: 'Pendente',  cls: 'bg-amber-900/60 text-amber-300' },
    completed: { label: 'Concluído', cls: 'bg-green-900/60 text-green-300' },
  }[status] || { label: status, cls: 'bg-slate-700 text-slate-300' };

  return `<span class="inline-flex items-center text-[0.7rem] font-semibold px-2 py-0.5 rounded-full ${cfg.cls}">${cfg.label}</span>`;
};

// Carregamento de dados

async function loadPage() {
  try {
    const [summary, payments, transactions, users] = await Promise.all([
      API.get('/finance/summary'),
      API.get('/finance/payments'),
      API.get('/finance/transactions'),
      API.get('/users'), // para popular o modal de pagamento
    ]);

    updateKPIs(summary.totals);
    Charts.cashFlow('chart-cashflow', summary.monthly_flow);
    
    renderPayments(payments);
    renderTransactions(transactions);

    // Preenche select do modal
    const select = document.getElementById('pay-payee');
    select.innerHTML = '<option value="">Selecione...</option>';
    users.filter(u => u.role === 'member').forEach(u => {
      select.add(new Option(u.name, u.id));
    });

  } catch (err) {
    console.error('Erro ao carregar dados financeiros:', err.message);
  }
}

function updateKPIs(totals) {
  document.getElementById('kpi-income').textContent   = formatCurrency(totals.total_income || 0);
  document.getElementById('kpi-expenses').textContent = formatCurrency(totals.total_expenses || 0);
  document.getElementById('kpi-balance').textContent  = formatCurrency(totals.balance || 0);
}

// Renderização das Tabelas

function renderPayments(payments) {
  const tbody = document.getElementById('payments-tbody');
  
  if (payments.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="px-4 py-6 text-center text-slate-500">Nenhum pagamento registrado.</td></tr>';
    return;
  }

  tbody.innerHTML = payments.map((p) => {
    const actionBtn = p.status === 'pending'
      ? `<button onclick="executePix('${p.id}')" class="text-xs bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-md transition font-medium shadow-[0_0_10px_rgba(99,102,241,0.2)] hover:shadow-[0_0_15px_rgba(99,102,241,0.4)]">
           Pagar via Pix
         </button>`
      : `<button onclick="viewReceipt('${p.id}')" class="text-xs text-slate-400 hover:text-indigo-400 transition underline decoration-slate-700 underline-offset-2">Ver recibo</button>`;

    return `
      <tr class="border-b border-slate-800/60 hover:bg-slate-800/30 transition-colors">
        <td class="px-4 py-3">
          <div class="flex items-center gap-2">
            <div class="w-6 h-6 bg-indigo-800 rounded-full flex items-center justify-center text-xs text-indigo-200">
              ${p.payee_avatar || '?'}
            </div>
            <span class="text-slate-300 font-medium">${p.payee_name}</span>
          </div>
        </td>
        <td class="px-4 py-3 text-slate-400">${p.reference || '—'}</td>
        <td class="px-4 py-3 text-slate-400 uppercase text-xs tracking-wider">${p.method}</td>
        <td class="px-4 py-3 text-white font-medium">${formatCurrency(p.amount)}</td>
        <td class="px-4 py-3">${badge(p.status)}</td>
        <td class="px-4 py-3 text-xs text-slate-500">${formatDate(p.paid_at)}</td>
        <td class="px-4 py-3 text-right">${actionBtn}</td>
      </tr>
    `;
  }).join('');
}

function renderTransactions(transactions) {
  const tbody = document.getElementById('transactions-tbody');
  
  if (transactions.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="px-4 py-6 text-center text-slate-500">Nenhuma transação registrada.</td></tr>';
    return;
  }

  tbody.innerHTML = transactions.map((t) => {
    const isIncome = t.type === 'income';
    const amountCls = isIncome ? 'text-green-400' : 'text-red-400';
    const amountPrefix = isIncome ? '+' : '-';
    const typeLabel = isIncome 
      ? '<span class="text-xs text-green-500 bg-green-900/20 px-2 py-0.5 rounded border border-green-800/50">Receita</span>' 
      : '<span class="text-xs text-red-500 bg-red-900/20 px-2 py-0.5 rounded border border-red-800/50">Despesa</span>';

    return `
      <tr class="border-b border-slate-800/60 hover:bg-slate-800/30 transition-colors">
        <td class="px-4 py-3 text-xs text-slate-400">${formatDate(t.date)}</td>
        <td class="px-4 py-3">
          <p class="text-slate-200">${t.description}</p>
          <p class="text-xs text-slate-500">${t.project_name || 'Sem projeto'}</p>
        </td>
        <td class="px-4 py-3 text-xs text-slate-400">${t.category || '—'}</td>
        <td class="px-4 py-3">${typeLabel}</td>
        <td class="px-4 py-3 text-right font-medium ${amountCls}">
          ${amountPrefix} ${formatCurrency(t.amount)}
        </td>
      </tr>
    `;
  }).join('');
}

// Ações (Pix e Abas)

async function executePix(paymentId) {
  if (!confirm('Deseja simular o pagamento via Pix agora? (O status passará para Concluído)')) return;

  try {
    const res = await API.post(`/finance/payments/${paymentId}/pay`);
    alert(`✅ ${res.message}\nID: ${res.e2e_id}\nRecibo: ${res.receipt_number}`);
    loadPage(); // Recarrega para atualizar a tabela e os KPIs
  } catch (err) {
    alert('Erro ao pagar: ' + err.message);
  }
}

async function viewReceipt(paymentId) {
  const receiptModal = document.getElementById('receipt-modal');
  
  // Abre o modal com estado de carregamento
  receiptModal.classList.remove('hidden');
  document.getElementById('receipt-amount').textContent = 'Carregando...';
  document.getElementById('receipt-number').textContent = '—';
  document.getElementById('receipt-e2e').textContent = '—';
  document.getElementById('receipt-payee').textContent = '—';
  document.getElementById('receipt-payee-email').textContent = '—';
  document.getElementById('receipt-payer').textContent = '—';
  document.getElementById('receipt-method').textContent = '—';
  document.getElementById('receipt-reference').textContent = '—';
  document.getElementById('receipt-date').textContent = '—';

  try {
    const res = await API.get(`/finance/payments/${paymentId}/receipt`);
    const d = res.data; // dados do recibo em data_json

    document.getElementById('receipt-amount').textContent       = formatCurrency(d.amount);
    document.getElementById('receipt-number').textContent       = d.receipt_number || res.receipt_number || '—';
    document.getElementById('receipt-e2e').textContent          = d.e2e_id || '—';
    document.getElementById('receipt-payee').textContent        = d.payee || '—';
    document.getElementById('receipt-payee-email').textContent  = d.payee_email || '—';
    document.getElementById('receipt-payer').textContent        = d.payer || '—';
    document.getElementById('receipt-method').textContent       = d.method || '—';
    document.getElementById('receipt-reference').textContent    = d.reference || '—';
    document.getElementById('receipt-date').textContent         = formatDate(d.issued_at);
  } catch (err) {
    document.getElementById('receipt-amount').textContent = 'Erro ao carregar recibo';
    console.error('Erro ao carregar recibo:', err.message);
  }
}

// Fechar modal de recibo
document.getElementById('receipt-close').addEventListener('click', () => {
  document.getElementById('receipt-modal').classList.add('hidden');
});
document.getElementById('receipt-modal').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) {
    document.getElementById('receipt-modal').classList.add('hidden');
  }
});


// Alternância de abas
document.getElementById('tab-payments').addEventListener('click', (e) => {
  e.target.classList.add('active', 'text-slate-300');
  e.target.classList.remove('text-slate-400');
  document.getElementById('tab-transactions').classList.remove('active', 'text-slate-300');
  document.getElementById('tab-transactions').classList.add('text-slate-400');
  
  document.getElementById('panel-payments').classList.remove('hidden');
  document.getElementById('panel-transactions').classList.add('hidden');
});

document.getElementById('tab-transactions').addEventListener('click', (e) => {
  e.target.classList.add('active', 'text-slate-300');
  e.target.classList.remove('text-slate-400');
  document.getElementById('tab-payments').classList.remove('active', 'text-slate-300');
  document.getElementById('tab-payments').classList.add('text-slate-400');
  
  document.getElementById('panel-transactions').classList.remove('hidden');
  document.getElementById('panel-payments').classList.add('hidden');
});

// Modal de Novo Pagamento

const modal = document.getElementById('payment-modal');
const form  = document.getElementById('payment-form');
const error = document.getElementById('pay-error');

document.getElementById('btn-new-payment').addEventListener('click', () => {
  form.reset();
  error.classList.add('hidden');
  modal.classList.remove('hidden');
});

document.getElementById('pay-cancel').addEventListener('click', () => {
  modal.classList.add('hidden');
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  error.classList.add('hidden');

  const payload = {
    payee_id:  document.getElementById('pay-payee').value,
    amount:    parseFloat(document.getElementById('pay-amount').value),
    pix_key:   document.getElementById('pay-pix-key').value,
    reference: document.getElementById('pay-ref').value,
    method:    'pix'
  };

  try {
    await API.post('/finance/payments', payload);
    modal.classList.add('hidden');
    loadPage();
  } catch (err) {
    error.textContent = err.message;
    error.classList.remove('hidden');
  }
});

// Expõe globalmente
window.executePix = executePix;
window.viewReceipt = viewReceipt;

loadPage();
