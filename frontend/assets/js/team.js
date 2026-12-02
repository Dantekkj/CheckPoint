// Carrega e exibe o desempenho da equipe: gráfico de barras,
//  ranking, cards individuais e radar por membro.

Auth.guard();
Auth.renderHeader();

let rankingData = [];

async function loadPage() {
  try {
    const [perfLogs, ranking] = await Promise.all([
      API.get('/performance?weeks=8'),
      API.get('/performance/ranking'),
    ]);

    rankingData = ranking;

    Charts.teamPerformance('chart-team-perf', perfLogs);
    renderRanking(ranking);
    renderMemberCards(ranking);
  } catch (err) {
    console.error('Erro ao carregar equipe:', err.message);
  }
}

// Ranking

function renderRanking(ranking) {
  const medals = ['🥇', '🥈', '🥉'];
  const list   = document.getElementById('ranking-list');

  list.innerHTML = ranking.map((m, i) => {
    const scoreColor =
      m.avg_score >= 85 ? 'text-green-400' :
      m.avg_score >= 65 ? 'text-amber-400' : 'text-red-400';

    return `
      <li class="flex items-center gap-3">
        <span class="text-lg w-6 text-center flex-shrink-0">${medals[i] || `${i + 1}.`}</span>
        <div class="w-7 h-7 bg-indigo-800 rounded-full flex items-center justify-center
                    text-xs text-indigo-200 flex-shrink-0 font-semibold">
          ${m.avatar}
        </div>
        <div class="flex-1 min-w-0">
          <p class="text-sm text-slate-200 font-medium truncate">${m.name}</p>
          <p class="text-xs text-slate-500">${m.position}</p>
        </div>
        <span class="text-sm font-bold ${scoreColor}">${m.avg_score}</span>
      </li>
    `;
  }).join('');
}

// Cards de membros

function renderMemberCards(ranking) {
  const container = document.getElementById('member-cards');

  container.innerHTML = ranking.map((m) => {
    const scoreColor =
      m.avg_score >= 85 ? 'text-green-400 bg-green-900/30' :
      m.avg_score >= 65 ? 'text-amber-400 bg-amber-900/30' :
                          'text-red-400 bg-red-900/30';

    const lateRate = m.total_tasks_done > 0
      ? Math.round((m.total_tasks_late / m.total_tasks_done) * 100)
      : 0;

    return `
      <div class="card rounded-xl p-4 cursor-pointer hover:border-indigo-600/50 transition-colors"
           onclick="showRadar('${m.id}')">
        <div class="flex items-center gap-3 mb-3">
          <div class="w-10 h-10 bg-indigo-700 rounded-full flex items-center justify-center
                      text-sm font-bold text-white flex-shrink-0">
            ${m.avatar}
          </div>
          <div class="flex-1 min-w-0">
            <p class="text-sm font-semibold text-white truncate">${m.name}</p>
            <p class="text-xs text-slate-500">${m.position}</p>
          </div>
          <span class="text-lg font-bold px-2 py-0.5 rounded-lg ${scoreColor}">${m.avg_score}</span>
        </div>

        <div class="grid grid-cols-3 gap-2 text-center">
          <div>
            <p class="text-base font-bold text-white">${m.total_tasks_done}</p>
            <p class="text-xs text-slate-500">Concluídas</p>
          </div>
          <div>
            <p class="text-base font-bold ${m.total_tasks_late > 0 ? 'text-red-400' : 'text-slate-400'}">${m.total_tasks_late}</p>
            <p class="text-xs text-slate-500">Atrasadas</p>
          </div>
          <div>
            <p class="text-base font-bold text-indigo-400">${m.total_hours}h</p>
            <p class="text-xs text-slate-500">Horas</p>
          </div>
        </div>

        <div class="mt-3 h-1.5 bg-slate-700 rounded-full overflow-hidden">
          <div class="h-full bg-indigo-500 rounded-full" style="width:${m.avg_score}%"></div>
        </div>
        <p class="text-xs text-slate-500 mt-1 text-right">Clique para ver perfil detalhado →</p>
      </div>
    `;
  }).join('');
}

// Radar individual

function showRadar(userId) {
  const member = rankingData.find((m) => m.id === userId);
  if (!member) return;

  document.getElementById('radar-section').classList.remove('hidden');
  document.getElementById('radar-name').textContent = member.name;

  Charts.memberRadar('chart-radar', member);

  // Rola suavemente até o gráfico radar
  document.getElementById('radar-section').scrollIntoView({ behavior: 'smooth' });
}

// Expõe para o onclick inline do HTML
window.showRadar = showRadar;

// Inicia
loadPage();
