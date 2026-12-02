// Gerencia projetos e fornece dados para o gráfico de burn-down.

const { v4: uuidv4 } = require('uuid');
const db = require('../database');

// Lista projetos com métricas de tarefas e progresso.

async function listProjects(req, res) {
  try {
    const projects = await db
      .prepare(
        `SELECT
           p.*,
           c.name AS client_name,
           COUNT(t.id)                                                    AS total_tasks,
           SUM(CASE WHEN t.status = 'done'        THEN 1 ELSE 0 END)    AS done_tasks,
           SUM(CASE WHEN t.status = 'in_progress' THEN 1 ELSE 0 END)    AS in_progress_tasks,
           SUM(CASE WHEN t.status = 'review'      THEN 1 ELSE 0 END)    AS review_tasks,
           SUM(CASE WHEN t.status = 'todo'        THEN 1 ELSE 0 END)    AS todo_tasks,
           ROUND(SUM(t.estimated_hours), 1)                              AS estimated_hours,
           ROUND(SUM(t.actual_hours), 1)                                 AS actual_hours
         FROM projects p
         LEFT JOIN clients c  ON p.client_id  = c.id
         LEFT JOIN tasks   t  ON t.project_id = p.id
         GROUP BY p.id
         ORDER BY p.created_at DESC`
      )
      .all();

    // Calcula o % de conclusão de cada projeto
    const enriched = projects.map((p) => ({
      ...p,
      completion_pct:
        p.total_tasks > 0
          ? Math.round((p.done_tasks / p.total_tasks) * 100)
          : 0,
    }));

    res.json(enriched);
  } catch (err) {
    console.error('[PROJECTS] Erro ao listar:', err);
    res.status(500).json({ error: 'Erro ao listar projetos' });
  }
}

// Detalhes de um projeto específico.

async function getProject(req, res) {
  try {
    const project = await db
      .prepare(
        `SELECT p.*, c.name AS client_name
         FROM projects p
         LEFT JOIN clients c ON p.client_id = c.id
         WHERE p.id = ?`
      )
      .get(req.params.id);

    if (!project) {
      return res.status(404).json({ error: 'Projeto não encontrado.' });
    }

    res.json(project);
  } catch (err) {
    console.error('[PROJECTS] Erro ao obter projeto:', err);
    res.status(500).json({ error: 'Erro ao obter projeto' });
  }
}

// Dados para o gráfico de burn-down.
// Compara tarefas ideais restantes vs. tarefas reais restantes ao longo do tempo.
async function getBurndown(req, res) {
  try {
    const { id } = req.params;

    const project = await db
      .prepare('SELECT start_date, end_date FROM projects WHERE id = ?')
      .get(id);

    if (!project) {
      return res.status(404).json({ error: 'Projeto não encontrado.' });
    }

    const totalTasksResult = await db
      .prepare('SELECT COUNT(*) AS n FROM tasks WHERE project_id = ?')
      .get(id);
    const totalTasks = totalTasksResult.n;

    // Busca a data de conclusão de cada tarefa para montar a linha real
    const completedDates = await db
      .prepare(
        `SELECT date(completed_at) AS day, COUNT(*) AS n
         FROM tasks
         WHERE project_id = ? AND status = 'done' AND completed_at IS NOT NULL
         GROUP BY day
         ORDER BY day ASC`
      )
      .all(id);

    // Monta os pontos da linha ideal (decaimento linear do início ao fim)
    const start = new Date(project.start_date);
    const end   = new Date(project.end_date);
    const totalDays = Math.ceil((end - start) / (1000 * 60 * 60 * 24));

    const idealLine = [];
    for (let i = 0; i <= totalDays; i += Math.max(1, Math.floor(totalDays / 20))) {
      const d = new Date(start);
      d.setDate(d.getDate() + i);
      idealLine.push({
        date: d.toISOString().split('T')[0],
        remaining: Math.max(0, totalTasks - Math.round((i / totalDays) * totalTasks)),
      });
    }

    // Monta a linha real cumulativa
    let doneSoFar = 0;
    const realLine = (completedDates || []).map((row) => {
      doneSoFar += row.n;
      return { date: row.day, remaining: totalTasks - doneSoFar };
    });

    res.json({ total_tasks: totalTasks, ideal: idealLine, real: realLine });
  } catch (err) {
    console.error('[PROJECTS] Erro ao obter burn-down:', err);
    res.status(500).json({ error: 'Erro ao obter burn-down' });
  }
}

// Cria um novo projeto.

async function createProject(req, res) {
  try {
    const { client_id, name, description, start_date, end_date, budget } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'O nome do projeto é obrigatório.' });
    }

    const id = 'p-' + uuidv4().slice(0, 8);

    await db.prepare(
      `INSERT INTO projects (id, client_id, name, description, start_date, end_date, budget)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, client_id ?? null, name, description ?? null,
          start_date ?? null, end_date ?? null, budget ?? 0);

    res.status(201).json({ id, name, status: 'active' });
  } catch (err) {
    console.error('[PROJECTS] Erro ao criar projeto:', err);
    res.status(500).json({ error: 'Erro ao criar projeto' });
  }
}

// Atualiza um projeto existente.

async function updateProject(req, res) {
  try {
    const { id } = req.params;
    const { name, description, status, start_date, end_date, budget } = req.body;

    const project = await db.prepare('SELECT id FROM projects WHERE id = ?').get(id);
    if (!project) {
      return res.status(404).json({ error: 'Projeto não encontrado.' });
    }

    await db.prepare(
      `UPDATE projects
       SET name        = COALESCE(?, name),
           description = COALESCE(?, description),
           status      = COALESCE(?, status),
           start_date  = COALESCE(?, start_date),
           end_date    = COALESCE(?, end_date),
           budget      = COALESCE(?, budget)
       WHERE id = ?`
    ).run(name ?? null, description ?? null, status ?? null,
          start_date ?? null, end_date ?? null, budget ?? null, id);

    res.json({ message: 'Projeto atualizado.' });
  } catch (err) {
    console.error('[PROJECTS] Erro ao atualizar projeto:', err);
    res.status(500).json({ error: 'Erro ao atualizar projeto' });
  }
}

module.exports = { listProjects, getProject, getBurndown, createProject, updateProject };
