// Servidor WebSocket para notificações e dados em tempo real.
// Clientes (navegadores) se conectam em ws://localhost:3000/ws
// e recebem eventos JSON sempre que algo relevante acontece no sistema.
// Também simula um "ticker" automático a cada 15s que empurra as
// estatísticas de tarefas atualizadas — isso mantém os gráficos do
// dashboard sempre frescos sem precisar de refresh.

const { WebSocketServer } = require('ws');
const db = require('./database');

function setupWebSocket(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  // Envia uma mensagem JSON para todos os clientes conectados
  async function broadcast(payload) {
    const msg = JSON.stringify(payload);
    wss.clients.forEach((client) => {
      // readyState 1 = OPEN
      if (client.readyState === 1) {
        client.send(msg);
      }
    });

    // Se o evento foi uma alteração de tarefas, envia também o dashboard atualizado imediatamente!
    if (payload.type === 'task_created' || payload.type === 'task_updated' || payload.type === 'task_deleted') {
      try {
        const [stats, summary, activity] = await Promise.all([
          getTaskStats(),
          getPerfSummary(),
          getRecentActivity(),
        ]);
        const tickMsg = JSON.stringify({
          type: 'dashboard_tick',
          data: { stats, summary, activity }
        });
        wss.clients.forEach((client) => {
          if (client.readyState === 1) {
            client.send(tickMsg);
          }
        });
      } catch (err) {
        console.error('[WS] Erro ao enviar tick após alteração:', err);
      }
    }
  }

  wss.on('connection', (ws, req) => {
    console.log(`[WS] Cliente conectado. Total: ${wss.clients.size}`);

    // Assim que o cliente conecta, manda o snapshot atual das stats
    sendDashboardSnapshot(ws);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        handleClientMessage(ws, msg);
      } catch {
        // ignora mensagens malformadas
      }
    });

    ws.on('close', () => {
      console.log(`[WS] Cliente desconectado. Total: ${wss.clients.size}`);
    });
  });

  // Ticker automático
  // A cada 15 segundos faz broadcast das stats do dashboard.
  // Em produção isso seria substituído por eventos reais (ex: após salvar no DB).
  const TICK_INTERVAL = 15_000;

  const ticker = setInterval(async () => {
    if (wss.clients.size === 0) return; // não gasta CPU se não há ninguém

    try {
      const [stats, summary, activity] = await Promise.all([
        getTaskStats(),
        getPerfSummary(),
        getRecentActivity(),
      ]);

      broadcast({ type: 'dashboard_tick', data: { stats, summary, activity } });
    } catch (err) {
      console.error('[WS] Erro no ticker:', err);
    }
  }, TICK_INTERVAL);

  // Limpa o timer quando o servidor encerra
  wss.on('close', () => clearInterval(ticker));

  return broadcast; // retornado para ser usado nos controllers
}

// Helpers de dado

function getTaskStats() {
  return db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'todo'        THEN 1 ELSE 0 END) AS todo,
         SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress,
         SUM(CASE WHEN status = 'review'      THEN 1 ELSE 0 END) AS review,
         SUM(CASE WHEN status = 'done'        THEN 1 ELSE 0 END) AS done,
         SUM(CASE WHEN due_date < date('now') AND status != 'done' THEN 1 ELSE 0 END) AS overdue
       FROM tasks`
    )
    .get();
}

function getPerfSummary() {
  return db
    .prepare(
      `SELECT
         ROUND(AVG(score), 1)        AS team_avg_score,
         SUM(tasks_done)             AS team_tasks_done,
         ROUND(SUM(hours_logged), 1) AS team_hours
       FROM performance_logs
       WHERE week_start >= date('now', '-28 days')`
    )
    .get();
}

function getRecentActivity() {
  return db
    .prepare(
      `SELECT t.title, t.status, t.created_at, u.name AS assignee_name, creator.name AS creator_name
       FROM tasks t
       LEFT JOIN users u ON t.assignee_id = u.id
       LEFT JOIN users creator ON t.created_by = creator.id
       ORDER BY t.created_at DESC
       LIMIT 5`
    )
    .all();
}

// Envia o snapshot completo do dashboard para um cliente recém-conectado
async function sendDashboardSnapshot(ws) {
  try {
    const [stats, summary, activity] = await Promise.all([
      getTaskStats(),
      getPerfSummary(),
      getRecentActivity(),
    ]);

    const payload = JSON.stringify({
      type: 'dashboard_snapshot',
      data: { stats, summary, activity },
    });

    if (ws.readyState === 1) {
      ws.send(payload);
    }
  } catch (err) {
    console.error('[WS] Erro ao enviar snapshot:', err);
  }
}

// Processa mensagens enviadas pelo cliente (ex: ping de keep-alive)
function handleClientMessage(ws, msg) {
  if (msg.type === 'ping') {
    ws.send(JSON.stringify({ type: 'pong' }));
  }
}

module.exports = { setupWebSocket };
