// Cria todas as tabelas do banco caso não existam.
// Rodado automaticamente na inicialização do app.

const db = require('../database');

async function runMigrations() {
  const migrations = [
    // Tabela de usuários (líder e membros da equipe)
    `CREATE TABLE IF NOT EXISTS users (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      email       TEXT NOT NULL UNIQUE,
      password    TEXT NOT NULL,
      role        TEXT NOT NULL DEFAULT 'member',
      position    TEXT,
      avatar      TEXT,
      hourly_rate REAL DEFAULT 0,
      is_active   INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Tabela de clientes
    `CREATE TABLE IF NOT EXISTS clients (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      email      TEXT,
      phone      TEXT,
      company    TEXT,
      notes      TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Projetos
    `CREATE TABLE IF NOT EXISTS projects (
      id          TEXT PRIMARY KEY,
      client_id   TEXT REFERENCES clients(id),
      name        TEXT NOT NULL,
      description TEXT,
      status      TEXT NOT NULL DEFAULT 'active',
      start_date  TEXT,
      end_date    TEXT,
      budget      REAL DEFAULT 0,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Tarefas
    `CREATE TABLE IF NOT EXISTS tasks (
      id              TEXT PRIMARY KEY,
      project_id      TEXT REFERENCES projects(id),
      assignee_id     TEXT REFERENCES users(id),
      created_by      TEXT REFERENCES users(id),
      title           TEXT NOT NULL,
      description     TEXT,
      priority        TEXT NOT NULL DEFAULT 'medium',
      status          TEXT NOT NULL DEFAULT 'todo',
      estimated_hours REAL DEFAULT 0,
      actual_hours    REAL DEFAULT 0,
      due_date        TEXT,
      completed_at    TEXT,
      created_at      TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Comentários
    `CREATE TABLE IF NOT EXISTS task_comments (
      id         TEXT PRIMARY KEY,
      task_id    TEXT NOT NULL REFERENCES tasks(id),
      user_id    TEXT NOT NULL REFERENCES users(id),
      content    TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Performance
    `CREATE TABLE IF NOT EXISTS performance_logs (
      id             TEXT PRIMARY KEY,
      user_id        TEXT NOT NULL REFERENCES users(id),
      week_start     TEXT NOT NULL,
      tasks_done     INTEGER DEFAULT 0,
      tasks_late     INTEGER DEFAULT 0,
      hours_logged   REAL DEFAULT 0,
      score          REAL DEFAULT 0,
      created_at     TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Pagamentos
    `CREATE TABLE IF NOT EXISTS payments (
      id           TEXT PRIMARY KEY,
      payer_id     TEXT NOT NULL REFERENCES users(id),
      payee_id     TEXT NOT NULL REFERENCES users(id),
      amount       REAL NOT NULL,
      method       TEXT NOT NULL DEFAULT 'pix',
      pix_key      TEXT,
      reference    TEXT,
      status       TEXT NOT NULL DEFAULT 'pending',
      paid_at      TEXT,
      created_at   TEXT NOT NULL DEFAULT (datetime('now'))
    )`,

    // Recibos
    `CREATE TABLE IF NOT EXISTS receipts (
      id          TEXT PRIMARY KEY,
      payment_id  TEXT NOT NULL REFERENCES payments(id),
      receipt_number TEXT NOT NULL,
      issued_at   TEXT NOT NULL DEFAULT (datetime('now')),
      data_json   TEXT
    )`,

    // Transações
    `CREATE TABLE IF NOT EXISTS transactions (
      id          TEXT PRIMARY KEY,
      project_id  TEXT REFERENCES projects(id),
      type        TEXT NOT NULL,
      category    TEXT,
      description TEXT NOT NULL,
      amount      REAL NOT NULL,
      date        TEXT NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    )`
  ];

  for (const migration of migrations) {
    await new Promise((resolve, reject) => {
      db.run(migration, (err) => {
        if (err) {
          console.error('[DB] Erro na migration:', err);
          reject(err);
        } else {
          resolve();
        }
      });
    });
  }

  console.log('[DB] Migrations executadas com sucesso.');
}

module.exports = { runMigrations };
