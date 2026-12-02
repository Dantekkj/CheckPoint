// Gestão de clientes e seus projetos associados.

const { v4: uuidv4 } = require('uuid');
const db = require('../database');

// Lista todos os clientes com contagem de projetos.

async function listClients(req, res) {
  try {
    const clients = await db
      .prepare(
        `SELECT
           c.*,
           COUNT(p.id) AS total_projects,
           SUM(p.budget) AS total_budget
         FROM clients c
         LEFT JOIN projects p ON p.client_id = c.id
         GROUP BY c.id
         ORDER BY c.name ASC`
      )
      .all();

    res.json(clients);
  } catch (err) {
    console.error('[CLIENTS] Erro ao listar clientes:', err);
    res.status(500).json({ error: 'Erro ao listar clientes' });
  }
}

// Detalhes do cliente + lista de projetos.

async function getClient(req, res) {
  try {
    const client = await db
      .prepare('SELECT * FROM clients WHERE id = ?')
      .get(req.params.id);

    if (!client) {
      return res.status(404).json({ error: 'Cliente não encontrado.' });
    }

    const projects = await db
      .prepare(
        `SELECT p.*,
                COUNT(t.id) AS total_tasks,
                SUM(CASE WHEN t.status = 'done' THEN 1 ELSE 0 END) AS done_tasks
         FROM projects p
         LEFT JOIN tasks t ON t.project_id = p.id
         WHERE p.client_id = ?
         GROUP BY p.id
         ORDER BY p.created_at DESC`
      )
      .all(req.params.id);

    res.json({ ...client, projects });
  } catch (err) {
    console.error('[CLIENTS] Erro ao obter cliente:', err);
    res.status(500).json({ error: 'Erro ao obter cliente' });
  }
}

// Cadastra um novo cliente.

async function createClient(req, res) {
  try {
    const { name, email, phone, company, notes } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'O nome do cliente é obrigatório.' });
    }

    const id = 'c-' + uuidv4().slice(0, 8);

    await db.prepare(
      `INSERT INTO clients (id, name, email, phone, company, notes)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, name, email ?? null, phone ?? null, company ?? null, notes ?? null);

    res.status(201).json({ id, name, email, phone, company, notes });
  } catch (err) {
    console.error('[CLIENTS] Erro ao criar cliente:', err);
    res.status(500).json({ error: 'Erro ao criar cliente' });
  }
}

// Atualiza dados de um cliente.

async function updateClient(req, res) {
  try {
    const { id } = req.params;
    const { name, email, phone, company, notes } = req.body;

    const client = await db.prepare('SELECT id FROM clients WHERE id = ?').get(id);
    if (!client) {
      return res.status(404).json({ error: 'Cliente não encontrado.' });
    }

    await db.prepare(
      `UPDATE clients
       SET name    = COALESCE(?, name),
           email   = COALESCE(?, email),
           phone   = COALESCE(?, phone),
           company = COALESCE(?, company),
           notes   = COALESCE(?, notes)
       WHERE id = ?`
    ).run(name ?? null, email ?? null, phone ?? null, company ?? null, notes ?? null, id);

    res.json({ message: 'Cliente atualizado.' });
  } catch (err) {
    console.error('[CLIENTS] Erro ao atualizar cliente:', err);
    res.status(500).json({ error: 'Erro ao atualizar cliente' });
  }
}

// Remove um cliente (só se não tiver projetos vinculados).

async function deleteClient(req, res) {
  try {
    const { id } = req.params;

    const hasProjects = await db
      .prepare('SELECT COUNT(*) AS n FROM projects WHERE client_id = ?')
      .get(id);

    if (hasProjects.n > 0) {
      return res.status(409).json({
        error: 'Não é possível remover um cliente com projetos vinculados.',
      });
    }

    await db.prepare('DELETE FROM clients WHERE id = ?').run(id);
    res.json({ message: 'Cliente removido.' });
  } catch (err) {
    console.error('[CLIENTS] Erro ao remover cliente:', err);
    res.status(500).json({ error: 'Erro ao remover cliente' });
  }
}

module.exports = { listClients, getClient, createClient, updateClient, deleteClient };
