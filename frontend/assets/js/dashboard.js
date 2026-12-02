//Lógica do painel principal: carrega KPIs, gráficos e gerencia o WebSocket.
// Inicialização

Auth.guard();
Auth.renderHeader();

// Variável global para as instâncias dos gráficos
let burndownChart = null;
let statusChart   = null;

// Carregamento inicial

async function loadDashboard() {
  try {
    // Dispara todas as chamadas em paralelo para ser mais rápido
    const [taskStats, perfSummary, burndownData] = await Promise.all([
      API.get('/tasks/stats'),
      API.get('/performance/summary'),
      API.get('/projects/p-001/burndown'),
    ]);

    updateKPIs(taskStats, perfSummary);
    renderCharts(taskStats, burndownData);
  } catch (err) {
    console.error('Erro ao carregar dashboard:', err.message);
  }
}

// KPIs

function updateKPIs(stats, perf) {
  document.getElementById('kpi-total').textContent   = stats.total ?? '—';
  document.getElementById('kpi-done').textContent    = stats.done  ?? '—';
  document.getElementById('kpi-overdue').textContent =
    `${stats.overdue ?? 0} atrasada${stats.overdue !== 1 ? 's' : ''}`;

  const pct = stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0;
  document.getElementById('kpi-done-bar').style.width = pct + '%';

  document.getElementById('kpi-score').textContent = perf?.team_avg_score ?? '—';
  document.getElementById('kpi-hours').textContent  = perf?.team_hours    ?? '—';
}

// Gráficos

function renderCharts(taskStats, burndown) {
  statusChart   = Charts.taskStatus('chart-status', taskStats);
  burndownChart = Charts.burndown('chart-burndown', burndown);
}

// Feed de atividade

function renderActivity(activities) {
  const list = document.getElementById('activity-list');

  if (!activities || activities.length === 0) {
    list.innerHTML = '<li class="text-sm text-slate-500">Nenhuma atividade recente.</li>';
    return;
  }

  list.innerHTML = activities.map((a) => {
    const date = a.created_at
      ? new Date(a.created_at).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
      : '';
    const creator = a.creator_name || 'Alguém';
    const assignee = a.assignee_name ? ` para ${a.assignee_name}` : '';
    return `
      <li class="flex items-start gap-3">
        <span class="mt-0.5 w-2 h-2 rounded-full bg-indigo-500 flex-shrink-0 mt-1.5"></span>
        <div>
          <p class="text-sm text-slate-200">${creator} criou a tarefa
            <span class="font-medium text-white">"${a.title}"</span>${assignee}
          </p>
          <p class="text-xs text-slate-500">${date}</p>
        </div>
      </li>
    `;
  }).join('');
}

// WebSocket

function connectWebSocket() {
  const wsUrl    = 'ws://localhost:3000/ws';
  const dotEl    = document.getElementById('ws-dot');
  const statusEl = document.getElementById('ws-status');

  let ws;
  let reconnectDelay = 2000;

  function connect() {
    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      dotEl.classList.remove('bg-red-500', 'bg-yellow-500');
      dotEl.classList.add('bg-green-500');
      statusEl.textContent = 'Ao vivo';
      reconnectDelay = 2000; // reseta o delay
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        handleWsMessage(msg);
      } catch {
        // ignora mensagens malformadas
      }
    };

    ws.onerror = () => {
      dotEl.classList.remove('bg-green-500');
      dotEl.classList.add('bg-yellow-500');
      statusEl.textContent = 'Reconectando...';
    };

    ws.onclose = () => {
      dotEl.classList.remove('bg-green-500', 'bg-yellow-500');
      dotEl.classList.add('bg-red-500');
      statusEl.textContent = 'Desconectado';
      // Tenta reconectar com back-off exponencial (máx 30s)
      setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 1.5, 30_000);
    };
  }

  connect();

  // Keep-alive: envia ping a cada 30s para manter a conexão aberta
  setInterval(() => {
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'ping' }));
    }
  }, 30_000);
}

function handleWsMessage(msg) {
  switch (msg.type) {
    case 'dashboard_snapshot':
    case 'dashboard_tick':
      // Atualiza KPIs e feed sem precisar recarregar a página
      updateKPIs(msg.data.stats, msg.data.summary);
      renderActivity(msg.data.activity);
      // Recria apenas o gráfico de status (mais leve)
      if (msg.data.stats) {
        Charts.taskStatus('chart-status', msg.data.stats);
      }
      break;

    case 'task_created':
    case 'task_updated':
    case 'task_deleted':
      // Recarrega os dados completos para manter tudo sincronizado
      loadDashboard();
      break;

    case 'payment_completed':
      // Mostra uma notificação discreta
      showToast(`💸 Pagamento de R$ ${msg.data.amount?.toLocaleString('pt-BR', {minimumFractionDigits: 2})} enviado para ${msg.data.payee}`);
      break;
  }
}

// Toast de notificação simples

function showToast(message) {
  const toast = document.createElement('div');
  toast.className = `
    fixed bottom-5 right-5 bg-slate-800 border border-slate-700 text-slate-200
    text-sm px-4 py-3 rounded-xl shadow-xl z-50 transition-all
  `;
  toast.textContent = message;
  document.body.appendChild(toast);

  // Remove após 4 segundos
  setTimeout(() => toast.remove(), 4000);
}

// Inicializa tudo

loadDashboard();
connectWebSocket();
