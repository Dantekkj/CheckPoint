// Lógica da página de clientes.

Auth.guard();
Auth.renderHeader();

if (!Auth.isLeader()) {
  alert('Acesso negado.');
  window.location.href = 'dashboard.html';
}

const formatCurrency = (val) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);

async function loadPage() {
  try {
    const clients = await API.get('/clients');
    renderTable(clients);
  } catch (err) {
    console.error('Erro ao carregar clientes:', err.message);
  }
}

function renderTable(clients) {
  const tbody = document.getElementById('clients-tbody');

  if (clients.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="px-4 py-8 text-center text-slate-500">Nenhum cliente encontrado.</td></tr>';
    return;
  }

  tbody.innerHTML = clients.map((c) => `
    <tr class="border-b border-slate-800/60 hover:bg-slate-800/30 transition-colors">
      <td class="px-4 py-3 text-slate-200 font-medium">${c.name}</td>
      <td class="px-4 py-3 text-slate-400">${c.company || '—'}</td>
      <td class="px-4 py-3">
        <p class="text-xs text-slate-400">${c.email || ''}</p>
        <p class="text-xs text-slate-500">${c.phone || ''}</p>
      </td>
      <td class="px-4 py-3 text-center text-indigo-400 font-medium">
        ${c.total_projects}
      </td>
      <td class="px-4 py-3 text-right text-green-400 font-medium">
        ${formatCurrency(c.total_budget || 0)}
      </td>
    </tr>
  `).join('');
}

loadPage();
