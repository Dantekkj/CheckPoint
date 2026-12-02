// CRUD de tarefas + filtros + atualização de status.

const { v4: uuidv4 } = require('uuid');
const db = require('../database');

// Query base para buscar tarefas com nome do responsável e do projeto
const BASE_QUERY = `
  SELECT
    t.*,
    u.name  AS assignee_name,
    u.avatar AS assignee_avatar,
    p.name  AS project_name
  FROM tasks t
  LEFT JOIN users    u ON t.assignee_id = u.id
  LEFT JOIN projects p ON t.project_id  = p.id
`;

// GET /api/tasks
async function listTasks(req, res) {
  try {
    const { project_id, assignee_id, status, priority } = req.query;

    // Monta os filtros dinamicamente para não precisar de múltiplas queries
    const conditions = [];
    const params = [];

    if (project_id)  { conditions.push('t.project_id = ?');  params.push(project_id);  }
    if (assignee_id) { conditions.push('t.assignee_id = ?'); params.push(assignee_id); }
    if (status)      { conditions.push('t.status = ?');      params.push(status);      }
    if (priority)    { conditions.push('t.priority = ?');    params.push(priority);    }

    // Membros só enxergam as tarefas deles próprios
    if (req.user.role === 'member') {
      conditions.push('t.assignee_id = ?');
      params.push(req.user.id);
    }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const tasks = await db.prepare(`${BASE_QUERY} ${where} ORDER BY t.due_date ASC`).all(...params);

    res.json(tasks);
  } catch (err) {
    console.error('[TASKS] Erro ao listar:', err);
    res.status(500).json({ error: 'Erro ao listar tarefas' });
  }
}

// Retorna contagens por status — usado nos cards do dashboard.

async function getTaskStats(req, res) {
  try {
    const stats = await db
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

    res.json(stats);
  } catch (err) {
    console.error('[TASKS] Erro ao buscar stats:', err);
    res.status(500).json({ error: 'Erro ao buscar estatísticas' });
  }
}

// Detalhes de uma tarefa + comentários.

async function getTask(req, res) {
  try {
    const task = await db.prepare(`${BASE_QUERY} WHERE t.id = ?`).get(req.params.id);

    if (!task) {
      return res.status(404).json({ error: 'Tarefa não encontrada.' });
    }

    const comments = await db
      .prepare(
        `SELECT tc.*, u.name AS author_name, u.avatar AS author_avatar
         FROM task_comments tc
         JOIN users u ON tc.user_id = u.id
         WHERE tc.task_id = ?
         ORDER BY tc.created_at ASC`
      )
      .all(task.id);

    res.json({ ...task, comments });
  } catch (err) {
    console.error('[TASKS] Erro ao obter tarefa:', err);
    res.status(500).json({ error: 'Erro ao obter tarefa' });
  }
}

// Cria uma nova tarefa (somente líder).

async function createTask(req, res) {
  try {
    const {
      project_id, assignee_id, title, description,
      priority = 'medium', status = 'todo',
      estimated_hours = 0, due_date,
    } = req.body;

    if (!title) {
      return res.status(400).json({ error: 'O título da tarefa é obrigatório.' });
    }

    const id = 't-' + uuidv4().slice(0, 8);

    await db.prepare(
      `INSERT INTO tasks
         (id, project_id, assignee_id, created_by, title, description, priority, status, estimated_hours, due_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, project_id ?? null, assignee_id ?? null, req.user.id,
          title, description ?? null, priority, status, estimated_hours, due_date ?? null);

    const task = await db.prepare(`${BASE_QUERY} WHERE t.id = ?`).get(id);

    // Notifica via WebSocket (se houver clientes conectados)
    if (req.app.locals.broadcast) {
      req.app.locals.broadcast({ type: 'task_created', data: task });
    }

    res.status(201).json(task);
  } catch (err) {
    console.error('[TASKS] Erro ao criar tarefa:', err);
    res.status(500).json({ error: 'Erro ao criar tarefa' });
  }
}

// Atualiza uma tarefa. Membros só podem alterar o status e as horas reais.

async function updateTask(req, res) {
  try {
    const { id } = req.params;
    const isLeader = req.user.role === 'leader';

    const task = await db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    if (!task) {
      return res.status(404).json({ error: 'Tarefa não encontrada.' });
    }

    // Membro só pode editar tarefas que são dele
    if (!isLeader && task.assignee_id !== req.user.id) {
      return res.status(403).json({ error: 'Você só pode editar as suas próprias tarefas.' });
    }

    const {
      title, description, priority, status,
      assignee_id, estimated_hours, actual_hours, due_date,
    } = req.body;

    // Detecta quando a tarefa foi concluída para gravar o timestamp
    const completedAt =
      status === 'done' && task.status !== 'done'
        ? new Date().toISOString()
        : task.completed_at;

    // Líderes podem alterar tudo; membros só alteram status e horas reais
    if (isLeader) {
      const valAssignee = assignee_id && assignee_id.trim() !== '' ? assignee_id : null;
      const valDueDate = due_date && due_date.trim() !== '' ? due_date : null;

      await db.prepare(
        `UPDATE tasks SET
           title = ?,
           description = COALESCE(?, description),
           priority = ?,
           status = ?,
           assignee_id = ?,
           estimated_hours = ?,
           actual_hours = ?,
           due_date = ?,
           completed_at = ?
         WHERE id = ?`
      ).run(title, description ?? null, priority, status,
            valAssignee, estimated_hours, actual_hours,
            valDueDate, completedAt, id);
    } else {
      await db.prepare(
        `UPDATE tasks SET
           status = ?,
           actual_hours = ?,
           completed_at = ?
         WHERE id = ?`
      ).run(status, actual_hours, completedAt, id);
    }

    const updated = await db.prepare(`${BASE_QUERY} WHERE t.id = ?`).get(id);

    if (req.app.locals.broadcast) {
      req.app.locals.broadcast({ type: 'task_updated', data: updated });
    }

    res.json(updated);
  } catch (err) {
    console.error('[TASKS] Erro ao atualizar tarefa:', err);
    res.status(500).json({ error: 'Erro ao atualizar tarefa' });
  }
}

// Remove uma tarefa (somente líder).

async function deleteTask(req, res) {
  try {
    const task = await db.prepare('SELECT id FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) {
      return res.status(404).json({ error: 'Tarefa não encontrada.' });
    }

    await db.prepare('DELETE FROM task_comments WHERE task_id = ?').run(req.params.id);
    await db.prepare('DELETE FROM tasks WHERE id = ?').run(req.params.id);

    if (req.app.locals.broadcast) {
      req.app.locals.broadcast({ type: 'task_deleted', data: { id: req.params.id } });
    }

    res.json({ message: 'Tarefa removida.' });
  } catch (err) {
    console.error('[TASKS] Erro ao remover tarefa:', err);
    res.status(500).json({ error: 'Erro ao remover tarefa' });
  }
}

// Adiciona um comentário/atualização de progresso a uma tarefa.

async function addComment(req, res) {
  try {
    const { content } = req.body;

    if (!content?.trim()) {
      return res.status(400).json({ error: 'O comentário não pode estar vazio.' });
    }

    const task = await db.prepare('SELECT id FROM tasks WHERE id = ?').get(req.params.id);
    if (!task) {
      return res.status(404).json({ error: 'Tarefa não encontrada.' });
    }

    const id = uuidv4();
    await db.prepare(
      'INSERT INTO task_comments (id, task_id, user_id, content) VALUES (?, ?, ?, ?)'
    ).run(id, req.params.id, req.user.id, content.trim());

    const comment = await db
      .prepare(
        `SELECT tc.*, u.name AS author_name, u.avatar AS author_avatar
         FROM task_comments tc
         JOIN users u ON tc.user_id = u.id
         WHERE tc.id = ?`
      )
      .get(id);

    res.status(201).json(comment);
  } catch (err) {
    console.error('[TASKS] Erro ao adicionar comentário:', err);
    res.status(500).json({ error: 'Erro ao adicionar comentário' });
  }
}

module.exports = { listTasks, getTaskStats, getTask, createTask, updateTask, deleteTask, addComment };
