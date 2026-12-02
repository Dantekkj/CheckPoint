// Lógica da página de tarefas: tabela com filtros, modal de criação/edição.

Auth.guard();
Auth.renderHeader();

// Helpers de badge
const STATUS_CONFIG = {
  todo:        { label: 'Pendente',      cls: 'bg-slate-700 text-slate-300' },
  in_progress: { label: 'Em andamento',  cls: 'bg-blue-900/60 text-blue-300' },
  review:      { label: 'Em revisão',    cls: 'bg-amber-900/60 text-amber-300' },
  done:        { label: 'Concluída',     cls: 'bg-green-900/60 text-green-300' },
};

const PRIORITY_CONFIG = {
  low:      { label: 'Baixa',    cls: 'bg-slate-700 text-slate-400' },
  medium:   { label: 'Média',    cls: 'bg-blue-900/60 text-blue-300' },
  high:     { label: 'Alta',     cls: 'bg-amber-900/60 text-amber-300' },
  critical: { label: 'Crítica',  cls: 'bg-red-900/60 text-red-400' },
};

function badge(cfg) {
  return `<span class="badge ${cfg.cls}">${cfg.label}</span>`;
}

function formatDate(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr + 'T00:00:00');
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const isPast = d < today;
  const label = d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
  return isPast
    ? `<span class="text-red-400">${label}</span>`
    : `<span>${label}</span>`;
}

// Carregamento de dados

let allUsers  = [];
let allTasks  = [];

async function loadPage() {
  try {
    [allUsers, allTasks] = await Promise.all([
      API.get('/users'),
      API.get('/tasks?project_id=p-001'),
    ]);

    populateFilters();
    renderTable(allTasks);
  } catch (err) {
    console.error('Erro ao carregar tarefas:', err.message);
  }
}

function populateFilters() {
  // Popula o select de membros no filtro e no modal
  const members = allUsers.filter((u) => u.role === 'member');
  const assigneeFilter = document.getElementById('filter-assignee');
  const assigneeModal  = document.getElementById('task-assignee');

  assigneeFilter.innerHTML = '<option value="">Todos os membros</option>';
  assigneeModal.innerHTML = '<option value="">Sem responsável</option>';

  members.forEach((u) => {
    const opt1 = new Option(u.name, u.id);
    const opt2 = new Option(u.name, u.id);
    assigneeFilter.appendChild(opt1);
    assigneeModal.appendChild(opt2);
  });
}

// Renderização da tabela

function renderTable(tasks) {
  const tbody = document.getElementById('tasks-tbody');

  if (tasks.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="px-4 py-8 text-center text-slate-500">Nenhuma tarefa encontrada.</td></tr>';
    return;
  }

  tbody.innerHTML = tasks.map((t) => {
    const statusCfg   = STATUS_CONFIG[t.status]   || { label: t.status,   cls: 'bg-slate-700 text-slate-300' };
    const priorityCfg = PRIORITY_CONFIG[t.priority] || { label: t.priority, cls: 'bg-slate-700 text-slate-300' };
    const hoursLabel  = `${t.actual_hours}h / ${t.estimated_hours}h`;

    const actions = Auth.isLeader()
      ? `<button onclick="openEditModal('${t.id}')"
           class="text-slate-500 hover:text-indigo-400 transition px-2 py-1 rounded text-xs">
           Editar
         </button>
         <button onclick="deleteTask('${t.id}')"
           class="text-slate-500 hover:text-red-400 transition px-2 py-1 rounded text-xs ml-1">
           Excluir
         </button>`
      : (t.assignee_id === Auth.getUser()?.id
          ? `<button onclick="openEditModal('${t.id}')"
               class="text-slate-500 hover:text-indigo-400 transition px-2 py-1 rounded text-xs">
               Atualizar
             </button>`
          : '');

    return `
      <tr class="border-b border-slate-800/60 hover:bg-slate-800/30 transition-colors">
        <td class="px-4 py-3">
          <p class="text-slate-200 font-medium">${t.title}</p>
          <p class="text-xs text-slate-500">${t.project_name || '—'}</p>
        </td>
        <td class="px-4 py-3">
          <div class="flex items-center gap-2">
            <div class="w-6 h-6 bg-indigo-800 rounded-full flex items-center justify-center text-xs text-indigo-200">
              ${t.assignee_avatar || '?'}
            </div>
            <span class="text-slate-300 text-xs">${t.assignee_name || '—'}</span>
          </div>
        </td>
        <td class="px-4 py-3">${badge(priorityCfg)}</td>
        <td class="px-4 py-3">${badge(statusCfg)}</td>
        <td class="px-4 py-3 text-xs">${formatDate(t.due_date)}</td>
        <td class="px-4 py-3 text-xs text-slate-400">${hoursLabel}</td>
        <td class="px-4 py-3 text-right">${actions}</td>
      </tr>
    `;
  }).join('');
}

// Filtros

function applyFilters() {
  const status   = document.getElementById('filter-status').value;
  const priority = document.getElementById('filter-priority').value;
  const assignee = document.getElementById('filter-assignee').value;

  const filtered = allTasks.filter((t) => {
    if (status   && t.status      !== status)   return false;
    if (priority && t.priority    !== priority) return false;
    if (assignee && t.assignee_id !== assignee) return false;
    return true;
  });

  renderTable(filtered);
}

document.getElementById('filter-status').addEventListener('change', applyFilters);
document.getElementById('filter-priority').addEventListener('change', applyFilters);
document.getElementById('filter-assignee').addEventListener('change', applyFilters);

// Modal

const modal       = document.getElementById('task-modal');
const modalTitle  = document.getElementById('modal-title');
const modalError  = document.getElementById('modal-error');
const taskForm    = document.getElementById('task-form');

function openCreateModal() {
  modalTitle.textContent = 'Nova Tarefa';
  taskForm.reset();
  document.getElementById('task-id').value = '';
  document.getElementById('task-status').value = 'todo';
  document.getElementById('task-actual-hours').value = 0;
  
  document.getElementById('task-title').disabled = false;
  document.getElementById('task-assignee').disabled = false;
  document.getElementById('task-priority').disabled = false;
  document.getElementById('task-due').disabled = false;
  document.getElementById('task-hours').disabled = false;

  document.getElementById('modal-delete').classList.add('hidden');

  modalError.classList.add('hidden');
  modal.classList.remove('hidden');
}

function openEditModal(taskId) {
  const task = allTasks.find((t) => t.id === taskId);
  if (!task) return;

  modalTitle.textContent = Auth.isLeader() ? 'Editar Tarefa' : 'Atualizar Status';
  document.getElementById('task-id').value       = task.id;
  document.getElementById('task-title').value    = task.title;
  document.getElementById('task-assignee').value = task.assignee_id || '';
  document.getElementById('task-priority').value = task.priority;
  document.getElementById('task-status').value   = task.status;
  document.getElementById('task-due').value      = task.due_date || '';
  document.getElementById('task-hours').value    = task.estimated_hours;
  document.getElementById('task-actual-hours').value = task.actual_hours || 0;
  
  const isLeader = Auth.isLeader();
  document.getElementById('task-title').disabled = !isLeader;
  document.getElementById('task-assignee').disabled = !isLeader;
  document.getElementById('task-priority').disabled = !isLeader;
  document.getElementById('task-due').disabled = !isLeader;
  document.getElementById('task-hours').disabled = !isLeader;

  const deleteBtn = document.getElementById('modal-delete');
  if (isLeader) {
    deleteBtn.classList.remove('hidden');
  } else {
    deleteBtn.classList.add('hidden');
  }

  modalError.classList.add('hidden');
  modal.classList.remove('hidden');
}

document.getElementById('modal-cancel').addEventListener('click', () => {
  modal.classList.add('hidden');
});

document.getElementById('btn-new-task')?.addEventListener('click', openCreateModal);

taskForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  modalError.classList.add('hidden');

  const id          = document.getElementById('task-id').value;
  const title       = document.getElementById('task-title').value.trim();
  const assignee_id = document.getElementById('task-assignee').value;
  const priority    = document.getElementById('task-priority').value;
  const status      = document.getElementById('task-status').value;
  const due_date    = document.getElementById('task-due').value;
  const estimated_hours = parseFloat(document.getElementById('task-hours').value) || 0;
  const actual_hours    = parseFloat(document.getElementById('task-actual-hours').value) || 0;

  try {
    if (id) {
      await API.patch(`/tasks/${id}`, { title, assignee_id, priority, status, due_date, estimated_hours, actual_hours });
    } else {
      await API.post('/tasks', { project_id: 'p-001', title, assignee_id, priority, status, due_date, estimated_hours, actual_hours });
    }
    modal.classList.add('hidden');
    await loadPage();
  } catch (err) {
    modalError.textContent = err.message;
    modalError.classList.remove('hidden');
  }
});

// Expõe para o onclick inline do HTML
window.openEditModal = openEditModal;

document.getElementById('modal-delete')?.addEventListener('click', async () => {
  const id = document.getElementById('task-id').value;
  if (!id) return;
  if (confirm('Tem certeza que deseja excluir esta tarefa?')) {
    try {
      await API.delete(`/tasks/${id}`);
      modal.classList.add('hidden');
      await loadPage();
    } catch (err) {
      alert(err.message);
    }
  }
});

async function deleteTask(taskId) {
  if (!confirm('Tem certeza que deseja excluir esta tarefa?')) return;
  try {
    await API.delete(`/tasks/${taskId}`);
    await loadPage();
  } catch (err) {
    alert(err.message);
  }
}
window.deleteTask = deleteTask;

// Inicia
loadPage();
