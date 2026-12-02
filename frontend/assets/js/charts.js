
// Fábrica de gráficos Chart.js reutilizáveis para o TaskHub.
// Cada função recebe o id do canvas e os dados, e retorna a instância do Chart.

const COLORS = {
  primary:    '#6366f1', // indigo
  success:    '#22c55e', // green
  warning:    '#f59e0b', // amber
  danger:     '#ef4444', // red
  info:       '#3b82f6', // blue
  purple:     '#a855f7',
  pink:       '#ec4899',
  teal:       '#14b8a6',
  muted:      '#94a3b8',
  bgCard:     '#1e293b',
};

// Opções padrão para todos os gráficos (tema escuro)
const DEFAULT_OPTS = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: {
      labels: { color: '#cbd5e1', font: { family: 'Inter', size: 12 } },
    },
    tooltip: {
      backgroundColor: '#0f172a',
      titleColor: '#e2e8f0',
      bodyColor: '#94a3b8',
      borderColor: '#334155',
      borderWidth: 1,
    },
  },
  scales: {
    x: {
      ticks: { color: '#64748b' },
      grid:  { color: '#1e293b' },
    },
    y: {
      ticks: { color: '#64748b' },
      grid:  { color: '#1e293b' },
    },
  },
};

const Charts = {
  _instances: {}, // guarda instâncias para poder destruí-las antes de recriar


// Destrói um gráfico existente antes de criar um novo no mesmo canvas.
//  Evita o erro "Canvas is already in use".

  _destroy(id) {
    if (this._instances[id]) {
      this._instances[id].destroy();
      delete this._instances[id];
    }
  },

  _save(id, chart) {
    this._instances[id] = chart;
    return chart;
  },

  // Gráfico de Rosca — status das tarefas
  taskStatus(canvasId, stats) {
    this._destroy(canvasId);
    const ctx = document.getElementById(canvasId).getContext('2d');

    const chart = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['Pendentes', 'Em andamento', 'Em revisão', 'Concluídas'],
        datasets: [{
          data: [stats.todo, stats.in_progress, stats.review, stats.done],
          backgroundColor: [COLORS.muted, COLORS.info, COLORS.warning, COLORS.success],
          borderWidth: 0,
          hoverOffset: 6,
        }],
      },
      options: {
        ...DEFAULT_OPTS,
        cutout: '70%',
        plugins: {
          ...DEFAULT_OPTS.plugins,
          legend: { position: 'bottom', labels: { color: '#cbd5e1', padding: 16 } },
        },
        scales: {}, // rosca não tem eixos
      },
    });

    return this._save(canvasId, chart);
  },

  // Burn-down — ideal vs. real
  burndown(canvasId, { ideal, real }) {
    this._destroy(canvasId);
    const ctx = document.getElementById(canvasId).getContext('2d');

    const chart = new Chart(ctx, {
      type: 'line',
      data: {
        labels: ideal.map((p) => p.date),
        datasets: [
          {
            label: 'Ideal',
            data: ideal.map((p) => p.remaining),
            borderColor: COLORS.muted,
            borderDash: [6, 4],
            tension: 0,
            pointRadius: 0,
            fill: false,
          },
          {
            label: 'Real',
            data: (() => {
              // Alinha os pontos reais com os labels do ideal
              const map = Object.fromEntries(real.map((p) => [p.date, p.remaining]));
              return ideal.map((p) => map[p.date] ?? null);
            })(),
            borderColor: COLORS.primary,
            backgroundColor: COLORS.primary + '22',
            tension: 0.3,
            pointRadius: 4,
            fill: true,
          },
        ],
      },
      options: {
        ...DEFAULT_OPTS,
        plugins: { ...DEFAULT_OPTS.plugins },
      },
    });

    return this._save(canvasId, chart);
  },

  // Barras — score semanal de cada membro
  teamPerformance(canvasId, logs) {
    this._destroy(canvasId);
    const ctx = document.getElementById(canvasId).getContext('2d');

    // Agrupa por semana e por usuário
    const weeks   = [...new Set(logs.map((l) => l.week_start))].sort();
    const members = [...new Map(logs.map((l) => [l.user_id, l.user_name])).entries()];

    const memberColors = [COLORS.primary, COLORS.success, COLORS.warning, COLORS.danger, COLORS.purple];

    const datasets = members.map(([uid, uname], i) => ({
      label: uname,
      data: weeks.map((w) => {
        const entry = logs.find((l) => l.user_id === uid && l.week_start === w);
        return entry ? Math.round(entry.score) : null;
      }),
      backgroundColor: memberColors[i % memberColors.length] + 'cc',
      borderColor:     memberColors[i % memberColors.length],
      borderWidth: 1,
      borderRadius: 4,
    }));

    const chart = new Chart(ctx, {
      type: 'bar',
      data: { labels: weeks.map((w) => w.slice(5)), datasets },
      options: {
        ...DEFAULT_OPTS,
        scales: {
          ...DEFAULT_OPTS.scales,
          y: { ...DEFAULT_OPTS.scales.y, min: 0, max: 100,
               title: { display: true, text: 'Score', color: '#64748b' } },
        },
      },
    });

    return this._save(canvasId, chart);
  },

  // Radar — perfil individual do membro
  memberRadar(canvasId, member) {
    this._destroy(canvasId);
    const ctx = document.getElementById(canvasId).getContext('2d');

    const score        = member.avg_score || 0;
    const onTimeRate   = member.total_tasks_done > 0
      ? Math.round(((member.total_tasks_done - (member.total_tasks_late || 0)) / member.total_tasks_done) * 100)
      : 0;
    const productivity = Math.min(100, Math.round((member.total_hours || 0) / 1.6)); // ~160h/mês = 100%
    const volume       = Math.min(100, (member.total_tasks_done || 0) * 8);           // 12+ tarefas = 100%

    const chart = new Chart(ctx, {
      type: 'radar',
      data: {
        labels: ['Score Geral', 'Pontualidade', 'Produtividade', 'Volume'],
        datasets: [{
          label: member.name,
          data: [score, onTimeRate, productivity, volume],
          borderColor: COLORS.primary,
          backgroundColor: COLORS.primary + '33',
          pointBackgroundColor: COLORS.primary,
          pointRadius: 4,
        }],
      },
      options: {
        ...DEFAULT_OPTS,
        scales: {
          r: {
            min: 0, max: 100,
            ticks: { stepSize: 20, color: '#64748b', backdropColor: 'transparent' },
            grid:  { color: '#1e293b' },
            pointLabels: { color: '#cbd5e1', font: { size: 12 } },
          },
        },
      },
    });

    return this._save(canvasId, chart);
  },

  // Linha — fluxo de caixa mensal
  cashFlow(canvasId, monthlyFlow) {
    this._destroy(canvasId);
    const ctx = document.getElementById(canvasId).getContext('2d');

    const labels   = monthlyFlow.map((m) => m.month);
    const incomes  = monthlyFlow.map((m) => m.income);
    const expenses = monthlyFlow.map((m) => m.expenses);
    const balance  = monthlyFlow.map((m) => (m.income || 0) - (m.expenses || 0));

    const chart = new Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Receitas',
            data: incomes,
            backgroundColor: COLORS.success + 'cc',
            borderRadius: 4,
          },
          {
            label: 'Despesas',
            data: expenses,
            backgroundColor: COLORS.danger + 'cc',
            borderRadius: 4,
          },
          {
            label: 'Saldo',
            data: balance,
            type: 'line',
            borderColor: COLORS.primary,
            backgroundColor: 'transparent',
            pointRadius: 5,
            tension: 0.3,
          },
        ],
      },
      options: {
        ...DEFAULT_OPTS,
        scales: {
          ...DEFAULT_OPTS.scales,
          y: { ...DEFAULT_OPTS.scales.y,
               title: { display: true, text: 'R$', color: '#64748b' } },
        },
      },
    });

    return this._save(canvasId, chart);
  },
};

window.Charts  = Charts;
window.COLORS  = COLORS;
