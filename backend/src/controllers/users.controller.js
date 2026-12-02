// Gerencia membros da equipe — listagem, criação, edição e métricas.


const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const db = require('../database');

// Lista todos os membros (sem a senha).

async function listUsers(req, res) {
  try {
    const users = await db
      .prepare(
        `SELECT id, name, email, role, position, avatar, hourly_rate, is_active, created_at
         FROM users
         ORDER BY role DESC, name ASC`
      )
      .all();

    res.json(users);
  } catch (err) {
    console.error('[USERS] Erro ao listar:', err);
    res.status(500).json({ error: 'Erro ao listar usuários' });
  }
}

// Detalhes de um usuário específico + suas métricas de tarefas.

async function getUser(req, res) {
  try {
    const { id } = req.params;

    const user = await db
      .prepare(
        `SELECT id, name, email, role, position, avatar, hourly_rate, is_active, created_at
         FROM users WHERE id = ?`
      )
      .get(id);

    if (!user) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    // Busca métricas de tarefas desse usuário no projeto ativo
    const taskStats = await db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
           SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress,
           SUM(CASE WHEN status = 'todo' THEN 1 ELSE 0 END) AS todo,
           SUM(CASE WHEN status = 'review' THEN 1 ELSE 0 END) AS review,
           SUM(actual_hours) AS total_hours
         FROM tasks
         WHERE assignee_id = ?`
      )
      .get(id);

    // Score médio das últimas 4 semanas
    const recentScore = await db
      .prepare(
        `SELECT AVG(score) AS avg_score
         FROM performance_logs
         WHERE user_id = ?
         ORDER BY week_start DESC
         LIMIT 4`
      )
      .get(id);

    res.json({
      ...user,
      task_stats: taskStats,
      avg_score: recentScore?.avg_score ? Math.round(recentScore.avg_score) : 0,
    });
  } catch (err) {
    console.error('[USERS] Erro ao buscar usuário:', err);
    res.status(500).json({ error: 'Erro ao buscar usuário' });
  }
}

// Cria um novo membro (somente líder pode fazer isso).

async function createUser(req, res) {
  try {
    const { name, email, password, role = 'member', position, hourly_rate = 0 } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Nome, e-mail e senha são obrigatórios.' });
    }

    const existing = await db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).json({ error: 'Este e-mail já está cadastrado.' });
    }

    const id = 'u-' + uuidv4().slice(0, 8);
    const hashedPassword = bcrypt.hashSync(password, 10);
    // Avatar = iniciais do nome
    const avatar = name.split(' ').map((n) => n[0]).join('').toUpperCase().slice(0, 2);

    await db.prepare(
      `INSERT INTO users (id, name, email, password, role, position, avatar, hourly_rate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, name, email, hashedPassword, role, position || null, avatar, hourly_rate);

    res.status(201).json({ id, name, email, role, position, avatar, hourly_rate });
  } catch (err) {
    console.error('[USERS] Erro ao criar usuário:', err);
    res.status(500).json({ error: 'Erro ao criar usuário' });
  }
}

// Atualiza dados de um membro.

async function updateUser(req, res) {
  try {
    const { id } = req.params;
    const { name, position, hourly_rate, is_active } = req.body;

    const user = await db.prepare('SELECT id FROM users WHERE id = ?').get(id);
    if (!user) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    await db.prepare(
      `UPDATE users
       SET name = COALESCE(?, name),
           position = COALESCE(?, position),
           hourly_rate = COALESCE(?, hourly_rate),
           is_active = COALESCE(?, is_active)
       WHERE id = ?`
    ).run(name ?? null, position ?? null, hourly_rate ?? null, is_active ?? null, id);

    res.json({ message: 'Usuário atualizado.' });
  } catch (err) {
    console.error('[USERS] Erro ao atualizar usuário:', err);
    res.status(500).json({ error: 'Erro ao atualizar usuário' });
  }
}

// Desativa um membro (soft delete — mantém histórico).

async function deactivateUser(req, res) {
  try {
    const { id } = req.params;

    if (id === req.user.id) {
      return res.status(400).json({ error: 'Você não pode desativar sua própria conta.' });
    }

    const user = await db.prepare('SELECT id FROM users WHERE id = ?').get(id);
    if (!user) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    await db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(id);
    res.json({ message: 'Membro desativado com sucesso.' });
  } catch (err) {
    console.error('[USERS] Erro ao desativar usuário:', err);
    res.status(500).json({ error: 'Erro ao desativar usuário' });
  }
}

module.exports = { listUsers, getUser, createUser, updateUser, deactivateUser };
