'use strict';

// Additive migrations only. The startup migrator backs up SQLite before these run.
module.exports = [
  `CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY, requester_id TEXT NOT NULL REFERENCES users(id),
    recipient_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL,
    description TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'general',
    priority TEXT NOT NULL DEFAULT 'medium', desired_date TEXT,
    status TEXT NOT NULL DEFAULT 'submitted', checklist TEXT NOT NULL DEFAULT '[]',
    task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS request_history (
    id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id),
    user_id TEXT NOT NULL REFERENCES users(id), action TEXT NOT NULL,
    content TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS request_attachments (
    id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES requests(id),
    file_name TEXT NOT NULL, file_path TEXT NOT NULL, file_type TEXT NOT NULL,
    file_size INTEGER NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS document_history (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents(id),
    user_id TEXT NOT NULL REFERENCES users(id), action TEXT NOT NULL,
    content TEXT NOT NULL, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
    type TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
    resource TEXT, resource_id TEXT, is_read INTEGER NOT NULL DEFAULT 0,
    dedupe_key TEXT UNIQUE, created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS user_preferences (
    user_id TEXT PRIMARY KEY REFERENCES users(id),
    preferences TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS requests_participants ON requests(requester_id, recipient_id, updated_at)',
  'CREATE INDEX IF NOT EXISTS request_history_request ON request_history(request_id, created_at)',
  'CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, is_read, created_at)',
  'CREATE INDEX IF NOT EXISTS document_history_doc ON document_history(document_id, created_at)',
  'CREATE INDEX IF NOT EXISTS extension_messages_participants ON extension_messages(from_user_id,to_user_id,created_at)'
];
