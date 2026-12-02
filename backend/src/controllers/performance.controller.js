// Consulta e registra logs de desempenho semanal da equipe.

const { v4: uuidv4 } = require('uuid');
const db = require('../database');

// Retorna o histórico de desempenho de todos os membros (últimas N semanas).

async function listPerformance(req, res) {
  try {
    const weeks = parseInt(req.query.weeks) || 8;
    const { user_id } = req.query;

    // Calcula a data de corte (N semanas atrás)
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - weeks * 7);
    const cutoffStr = cutoff.toISOString().split('T')[0];

    const conditions = ['pl.week_start >= ?'];
    const params = [cutoffStr];

    if (user_id) {
      conditions.push('pl.user_id = ?');
      params.push(user_id);
    }

    const logs = await db
      .prepare(
        `SELECT pl.*, u.name AS user_name, u.avatar, u.position
         FROM performance_logs pl
         JOIN users u ON pl.user_id = u.id
         WHERE ${conditions.join(' AND ')}
         ORDER BY pl.week_start ASC, u.name ASC`
      )
      .all(...params);

    res.json(logs);
  } catch (err) {
    console.error('[PERFORMANCE] Erro ao listar:', err);
    res.status(500).json({ error: 'Erro ao listar desempenho' });
  }
}

// Ranking dos membros baseado no score médio das últimas 4 semanas.
async function getRanking(req, res) {
  try {
    const ranking = await db
      .prepare(
        `SELECT
           u.id, u.name, u.avatar, u.position,
           ROUND(AVG(pl.score), 1)        AS avg_score,
           SUM(pl.tasks_done)             AS total_tasks_done,
           SUM(pl.tasks_late)             AS total_tasks_late,
           ROUND(SUM(pl.hours_logged), 1) AS total_hours
         FROM users u
         JOIN performance_logs pl ON pl.user_id = u.id
         WHERE u.role = 'member'
           AND pl.week_start >= date('now', '-28 days')
         GROUP BY u.id
         ORDER BY avg_score DESC`
      )
      .all();

    res.json(ranking);
  } catch (err) {
    console.error('[PERFORMANCE] Erro ao listar ranking:', err);
    res.status(500).json({ error: 'Erro ao listar ranking' });
  }
}

// Resumo geral da equipe: score médio, horas totais, tarefas etc.

async function getSummary(req, res) {
  try {
    const summary = await db
      .prepare(
        `SELECT
           ROUND(AVG(score), 1)        AS team_avg_score,
           SUM(tasks_done)             AS team_tasks_done,
           SUM(tasks_late)             AS team_tasks_late,
           ROUND(SUM(hours_logged), 1) AS team_hours
         FROM performance_logs
         WHERE week_start >= date('now', '-28 days')`
      )
      .get();

    res.json(summary);
  } catch (err) {
    console.error('[PERFORMANCE] Erro ao obter resumo:', err);
    res.status(500).json({ error: 'Erro ao obter resumo' });
  }
}

// Registra ou atualiza o log de desempenho de um membro para a semana atual. 
// Normalmente chamado por um job automático, mas pode ser feito manualmente pelo líder.
async function upsertPerformance(req, res) {
  try {
    const { user_id, week_start, tasks_done, tasks_late, hours_logged } = req.body;

    if (!user_id || !week_start) {
      return res.status(400).json({ error: 'user_id e week_start são obrigatórios.' });
    }

    // Fórmula de score:
    //   - Base 100 pontos
    //   - +5 por tarefa concluída no prazo
    //   - -15 por tarefa atrasada
    //   - Bônus de até 10 pts proporcional às horas (máx 45h/semana)
    const baseScore = 60;
    const onTimeBonus = (tasks_done - tasks_late) * 8;
    const latepenalty = tasks_late * 15;
    const hoursBonus = Math.min(hours_logged / 45, 1) * 10;
    const score = Math.max(0, Math.min(100, baseScore + onTimeBonus - latepenalty + hoursBonus));

    // Verifica se já existe um log para esse usuário/semana
    const existing = await db
      .prepare('SELECT id FROM performance_logs WHERE user_id = ? AND week_start = ?')
      .get(user_id, week_start);

    if (existing) {
      await db.prepare(
        `UPDATE performance_logs
         SET tasks_done = ?, tasks_late = ?, hours_logged = ?, score = ?
         WHERE id = ?`
      ).run(tasks_done, tasks_late, hours_logged, score, existing.id);
      return res.json({ id: existing.id, score });
    }

    const id = uuidv4();
    await db.prepare(
      `INSERT INTO performance_logs (id, user_id, week_start, tasks_done, tasks_late, hours_logged, score)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, user_id, week_start, tasks_done, tasks_late, hours_logged, score);

    res.status(201).json({ id, score });
  } catch (err) {
    console.error('[PERFORMANCE] Erro ao registrar desempenho:', err);
    res.status(500).json({ error: 'Erro ao registrar desempenho' });
  }
}

module.exports = { listPerformance, getRanking, getSummary, upsertPerformance };