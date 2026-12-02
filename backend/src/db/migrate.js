'use strict';

const db = require('../database');
const path = require('path');
const { BACKUP_DIR } = require('../config');
const cosmosSchema = require('./cosmos-schema');
const adminSchema = require('./admin-schema');
const twoFactorSchema = require('./two-factor-schema');
const { migrateLegacyTotpSecrets } = require('../services/two-factor');

const baseSchema = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', position TEXT,
    avatar TEXT, is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY, assignee_id TEXT REFERENCES users(id),
    validator_id TEXT REFERENCES users(id), created_by TEXT REFERENCES users(id),
    title TEXT NOT NULL, description TEXT, priority TEXT NOT NULL DEFAULT 'medium',
    status TEXT NOT NULL DEFAULT 'pending', due_date TEXT,
    executor_checkin_at TEXT, executor_checkin_note TEXT,
    validator_checkin_at TEXT, validator_checkin_note TEXT, validator_decision TEXT,
    return_count INTEGER NOT NULL DEFAULT 0, completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS task_comments (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id),
    user_id TEXT NOT NULL REFERENCES users(id), content TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'comment', created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS performance_logs (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
    week_start TEXT NOT NULL, tasks_done INTEGER DEFAULT 0,
    tasks_returned INTEGER DEFAULT 0, approval_rate REAL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT,
    file_name TEXT NOT NULL, file_path TEXT NOT NULL, file_size INTEGER,
    file_type TEXT NOT NULL, sender_id TEXT NOT NULL REFERENCES users(id),
    recipient_id TEXT NOT NULL REFERENCES users(id), doc_type TEXT NOT NULL DEFAULT 'general',
    related_task_id TEXT REFERENCES tasks(id), status TEXT NOT NULL DEFAULT 'pending_signature',
    message TEXT, sender_signed_at TEXT, sender_signature TEXT,
    recipient_signed_at TEXT, recipient_signature TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS extensions (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
    extension_number TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS extension_messages (
    id TEXT PRIMARY KEY, from_ext TEXT NOT NULL, to_ext TEXT NOT NULL,
    from_user_id TEXT NOT NULL REFERENCES users(id),
    to_user_id TEXT NOT NULL REFERENCES users(id), content TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0, edited_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
];

async function runMigrations() {
  await db.ready;
  const version = await db.prepare('PRAGMA user_version').get();
  let currentVersion = version.user_version;
  if (currentVersion >= 11) return { changed: false };

  const existing = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get();
  let backup = null;
  let changed = false;
  async function backupOnce(label) {
    if (!existing || backup) return;
    backup = await db.backup(path.join(BACKUP_DIR, `${label}-${Date.now()}.sqlite`));
    console.log('[DB] Backup consistente verificado antes da migração.');
  }

  if (currentVersion < 2) {
    await backupOnce('before-cosmos-v2');
    await db.transaction(async tx => {
      for (const sql of baseSchema) await tx.exec(sql);
      const messageColumns = await tx.prepare('PRAGMA table_info(extension_messages)').all();
      if (!messageColumns.some(column => column.name === 'edited_at')) {
        await tx.exec('ALTER TABLE extension_messages ADD COLUMN edited_at TEXT');
      }
      const userColumns = await tx.prepare('PRAGMA table_info(users)').all();
      if (!userColumns.some(column => column.name === 'must_change_password')) {
        await tx.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
      }
      if (!userColumns.some(column => column.name === 'totp_secret')) {
        await tx.exec('ALTER TABLE users ADD COLUMN totp_secret TEXT');
      }
      if (!userColumns.some(column => column.name === 'totp_enabled')) {
        await tx.exec('ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0');
      }
      await tx.exec(`CREATE TABLE IF NOT EXISTS auth_sessions (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON auth_sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id,status);
      CREATE INDEX IF NOT EXISTS idx_tasks_validator ON tasks(validator_id,status);
      CREATE INDEX IF NOT EXISTS idx_comments_task ON task_comments(task_id,created_at);
      CREATE INDEX IF NOT EXISTS idx_messages_recipient ON extension_messages(to_user_id,is_read);`);
      for (const sql of cosmosSchema) await tx.exec(sql);
      await tx.prepare("UPDATE tasks SET status='returned' WHERE status='pending' AND validator_decision='returned'").run();
      const integrity = await tx.prepare('PRAGMA foreign_key_check').all();
      if (integrity.length) throw new Error('A migração encontrou referências inválidas; transação revertida.');
      await tx.exec('PRAGMA user_version=2');
    });
    currentVersion = 2;
    changed = true;
    console.log('[DB] Migração COSMOS v2 concluída.');
  }

  if (currentVersion < 3) {
    await backupOnce('before-admin-master-v3');
    await db.transaction(async tx => {
      const sessionColumns = await tx.prepare('PRAGMA table_info(auth_sessions)').all();
      if (!sessionColumns.some(column => column.name === 'authenticated_at')) {
        await tx.exec('ALTER TABLE auth_sessions ADD COLUMN authenticated_at TEXT');
      }
      if (!sessionColumns.some(column => column.name === 'second_factor_at')) {
        await tx.exec('ALTER TABLE auth_sessions ADD COLUMN second_factor_at TEXT');
      }
      await tx.prepare('UPDATE auth_sessions SET authenticated_at=COALESCE(authenticated_at,created_at)').run();
      for (const sql of adminSchema) await tx.exec(sql);
      await tx.prepare(`INSERT OR IGNORE INTO organization_policies
        (id,require_2fa_admin_master,require_2fa_leaders,ai_enabled,ai_privacy_approved,updated_at)
        VALUES(1,1,0,0,0,?)`).run(new Date().toISOString());
      const integrity = await tx.prepare('PRAGMA foreign_key_check').all();
      if (integrity.length) throw new Error('A migração administrativa encontrou referências inválidas; transação revertida.');
      await tx.exec('PRAGMA user_version=3');
    });
    changed = true;
    console.log('[DB] Migração administrativa v3 concluída.');
  }

  if (currentVersion < 4) {
    await backupOnce('before-secure-2fa-v4');
    await db.transaction(async tx => {
      // Reapply idempotent v3 schema because early development copies may have
      // reached user_version=3 before every additive table was introduced.
      for (const sql of adminSchema) await tx.exec(sql);
      const userColumns = await tx.prepare('PRAGMA table_info(users)').all();
      if (!userColumns.some(column => column.name === 'totp_secret_encrypted')) {
        await tx.exec('ALTER TABLE users ADD COLUMN totp_secret_encrypted TEXT');
      }
      if (!userColumns.some(column => column.name === 'totp_configured_at')) {
        await tx.exec('ALTER TABLE users ADD COLUMN totp_configured_at TEXT');
      }
      if (!userColumns.some(column => column.name === 'totp_last_used_step')) {
        await tx.exec('ALTER TABLE users ADD COLUMN totp_last_used_step INTEGER');
      }
      if (!userColumns.some(column => column.name === 'force_2fa_setup')) {
        await tx.exec('ALTER TABLE users ADD COLUMN force_2fa_setup INTEGER NOT NULL DEFAULT 0 CHECK (force_2fa_setup IN (0,1))');
      }
      if (!userColumns.some(column => column.name === 'force_2fa_reason')) {
        await tx.exec('ALTER TABLE users ADD COLUMN force_2fa_reason TEXT');
      }
      for (const sql of twoFactorSchema) await tx.exec(sql);
      await migrateLegacyTotpSecrets(tx);
      await tx.prepare(`UPDATE users SET totp_configured_at=COALESCE(totp_configured_at,created_at,?)
        WHERE totp_enabled=1`).run(new Date().toISOString());
      const integrity = await tx.prepare('PRAGMA foreign_key_check').all();
      if (integrity.length) throw new Error('A migração de 2FA encontrou referências inválidas; transação revertida.');
      await tx.exec('PRAGMA user_version=4');
    });
    currentVersion = 4;
    changed = true;
    console.log('[DB] Migração de 2FA seguro v4 concluída.');
  }

  if (currentVersion < 5) {
    await backupOnce('before-gemini-ai-v5');
    await db.transaction(async tx => {
      for (const sql of adminSchema) await tx.exec(sql);
      const policyColumns = await tx.prepare('PRAGMA table_info(organization_policies)').all();
      if (!policyColumns.some(column => column.name === 'ai_provider')) {
        await tx.exec("ALTER TABLE organization_policies ADD COLUMN ai_provider TEXT NOT NULL DEFAULT 'gemini'");
      }
      if (!policyColumns.some(column => column.name === 'ai_model')) {
        await tx.exec("ALTER TABLE organization_policies ADD COLUMN ai_model TEXT NOT NULL DEFAULT 'gemini-2.5-flash'");
      }
      if (!policyColumns.some(column => column.name === 'ai_api_key_encrypted')) {
        await tx.exec('ALTER TABLE organization_policies ADD COLUMN ai_api_key_encrypted TEXT');
      }
      if (!policyColumns.some(column => column.name === 'ai_transcription_enabled')) {
        await tx.exec('ALTER TABLE organization_policies ADD COLUMN ai_transcription_enabled INTEGER NOT NULL DEFAULT 1 CHECK (ai_transcription_enabled IN (0,1))');
      }
      if (!policyColumns.some(column => column.name === 'ai_last_tested_at')) {
        await tx.exec('ALTER TABLE organization_policies ADD COLUMN ai_last_tested_at TEXT');
      }
      if (!policyColumns.some(column => column.name === 'ai_last_test_status')) {
        await tx.exec('ALTER TABLE organization_policies ADD COLUMN ai_last_test_status TEXT');
      }
      if (!policyColumns.some(column => column.name === 'ai_last_test_message')) {
        await tx.exec('ALTER TABLE organization_policies ADD COLUMN ai_last_test_message TEXT');
      }
      const integrity = await tx.prepare('PRAGMA foreign_key_check').all();
      if (integrity.length) throw new Error('A migração de IA Gemini encontrou referências inválidas; transação revertida.');
      await tx.exec('PRAGMA user_version=5');
    });
    currentVersion = 5;
    changed = true;
    console.log('[DB] Migração Gemini IA v5 concluída.');
  }

  // Áudio privado em Ramais: esquema aditivo, sem tocar em mensagens antigas.
  if (currentVersion < 6) {
    await backupOnce('before-private-voice-v6');
    await db.transaction(async tx => {
      const columns = await tx.prepare('PRAGMA table_info(extension_messages)').all();
      const existingColumns = new Set(columns.map(column => column.name));
      const additions = [
        ['message_type', "TEXT NOT NULL DEFAULT 'text'"],
        ['audio_file_name', 'TEXT'],
        ['audio_file_path', 'TEXT'],
        ['audio_file_type', 'TEXT'],
        ['audio_file_size', 'INTEGER'],
      ];
      for (const [name, definition] of additions) {
        if (!existingColumns.has(name)) await tx.exec(`ALTER TABLE extension_messages ADD COLUMN ${name} ${definition}`);
      }
      const integrity = await tx.prepare('PRAGMA foreign_key_check').all();
      if (integrity.length) throw new Error('A migração de áudios encontrou referências inválidas; transação revertida.');
      await tx.exec('PRAGMA user_version=6');
    });
    currentVersion = 6;
    changed = true;
    console.log('[DB] Migração de mensagens de voz v6 concluída.');
  }

  // v7: four canonical roles, pending admission and scoped administrative capabilities.
  // All changes are additive or data-preserving. Existing accounts remain active, but
  // a fully verified second factor is now mandatory at each new login.
  if (currentVersion < 7) {
    await backupOnce('before-cosmos-identity-v7');
    await db.transaction(async tx => {
      const columns = new Set((await tx.prepare('PRAGMA table_info(users)').all()).map(c => c.name));
      const additions = [
        ['admission_status', "TEXT NOT NULL DEFAULT 'active'"],
        ['admission_requested_at', 'TEXT'],
        ['admission_reviewed_at', 'TEXT'],
        ['admission_reviewed_by', 'TEXT REFERENCES users(id)'],
        ['requested_team_id', 'TEXT REFERENCES teams(id)'],
        ['department', 'TEXT'],
      ];
      for (const [col, definition] of additions) {
        if (!columns.has(col)) await tx.exec(`ALTER TABLE users ADD COLUMN ${col} ${definition}`);
      }
      await tx.exec(`CREATE TABLE IF NOT EXISTS admin_capabilities (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        configure_ai INTEGER NOT NULL DEFAULT 0 CHECK(configure_ai IN (0,1)),
        manage_users INTEGER NOT NULL DEFAULT 0 CHECK(manage_users IN (0,1)),
        manage_tasks INTEGER NOT NULL DEFAULT 0 CHECK(manage_tasks IN (0,1)),
        manage_teams INTEGER NOT NULL DEFAULT 0 CHECK(manage_teams IN (0,1)),
        view_metrics INTEGER NOT NULL DEFAULT 0 CHECK(view_metrics IN (0,1)),
        assigned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL
      )`);
      await tx.prepare("UPDATE users SET role='manager' WHERE role='leader'").run();
      await tx.prepare("UPDATE users SET role='employee' WHERE role='member'").run();
      // Prevent any second Master, including through concurrent direct SQL writes.
      await tx.exec("CREATE UNIQUE INDEX IF NOT EXISTS uq_single_admin_master ON users(role) WHERE role='admin_master'");
      await tx.prepare("UPDATE users SET force_2fa_setup=1,force_2fa_reason='required' WHERE totp_enabled=0 AND is_active=1").run();
      await tx.prepare('UPDATE organization_policies SET require_2fa_leaders=1 WHERE id=1').run();
      // Do not preserve a legacy unscoped, organization-wide manager view.
      await tx.prepare(`INSERT OR IGNORE INTO leader_scope_state(user_id,is_scoped,configured_by,configured_at)
        SELECT id,1,NULL,? FROM users WHERE role='manager'`).run(new Date().toISOString());
      // No partially-authenticated session survives the new authentication boundary.
      await tx.prepare('DELETE FROM auth_sessions WHERE second_factor_at IS NULL').run();
      const integrity = await tx.prepare('PRAGMA foreign_key_check').all();
      if (integrity.length) throw new Error('Migração v7: referências inválidas; transação revertida.');
      await tx.exec('PRAGMA user_version=7');
    });
    currentVersion = 7;
    changed = true;
    console.log('[DB] Migração de identidade e permissões v7 concluída.');
  }

  // v8: guest accounts and indexed access administration. No existing records are modified.
  if (currentVersion < 8) {
    await backupOnce('before-cosmos-access-v8');
    await db.transaction(async tx => {
      const columns=new Set((await tx.prepare('PRAGMA table_info(users)').all()).map(c=>c.name));
      if(!columns.has('avatar_file')) await tx.exec('ALTER TABLE users ADD COLUMN avatar_file TEXT');
      await tx.exec('CREATE INDEX IF NOT EXISTS idx_users_role_admission ON users(role,admission_status,is_active)');
      const integrity = await tx.prepare('PRAGMA foreign_key_check').all();
      if (integrity.length) throw new Error('Migração v8: referências inválidas; transação revertida.');
      await tx.exec('PRAGMA user_version=8');
    });
    currentVersion = 8;
    changed = true;
    console.log('[DB] Migração de contas e perfis v8 concluída.');
  }

  // v9: additive calendar, private task attachments, safe account archiving and 15min 2FA handoff.
  if (currentVersion < 9) {
    await backupOnce('before-cosmos-v9');
    await db.transaction(async tx => {
      const columns = new Set((await tx.prepare('PRAGMA table_info(users)').all()).map(c => c.name));
      if (!columns.has('deleted_at')) await tx.exec('ALTER TABLE users ADD COLUMN deleted_at TEXT');
      await tx.exec(`CREATE TABLE IF NOT EXISTS recent_2fa_devices (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        verified_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_recent_2fa_user ON recent_2fa_devices(user_id,expires_at);
      CREATE TABLE IF NOT EXISTS calendar_events (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT,
        event_type TEXT NOT NULL CHECK(event_type IN ('meeting','event','leave')),
        starts_at TEXT NOT NULL, ends_at TEXT NOT NULL,
        visibility TEXT NOT NULL CHECK(visibility IN ('everyone','team','participants')),
        team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS calendar_event_participants (
        event_id TEXT NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY(event_id,user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_calendar_date ON calendar_events(starts_at);
      CREATE TABLE IF NOT EXISTS task_comment_attachments (
        id TEXT PRIMARY KEY,
        comment_id TEXT NOT NULL REFERENCES task_comments(id) ON DELETE CASCADE,
        file_name TEXT NOT NULL, file_path TEXT NOT NULL,
        file_type TEXT NOT NULL, file_size INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_task_comment_files ON task_comment_attachments(comment_id);`);
      const policyColumns=await tx.prepare('PRAGMA table_info(organization_policies)').all();
      if(!policyColumns.some(c=>c.name==='session_duration_hours'))
        await tx.exec('ALTER TABLE organization_policies ADD COLUMN session_duration_hours INTEGER NOT NULL DEFAULT 8');
      const integrity = await tx.prepare('PRAGMA foreign_key_check').all();
      if (integrity.length) throw new Error('Migração v9: referências inválidas; transação revertida.');
      await tx.exec('PRAGMA user_version=9');
    });
    currentVersion=9; changed=true;
    console.log('[DB] Migração COSMOS v9 concluída.');
  }


  // v10: consentimento individual versionado e identificação explícita de tarefas pessoais.
  // Dados de trabalho e credenciais existentes são preservados integralmente.
  if (currentVersion < 10) {
    await backupOnce('before-cosmos-v10');
    await db.transaction(async tx => {
      const taskColumns = new Set((await tx.prepare('PRAGMA table_info(tasks)').all()).map(c => c.name));
      if (!taskColumns.has('is_personal')) {
        await tx.exec('ALTER TABLE tasks ADD COLUMN is_personal INTEGER NOT NULL DEFAULT 0 CHECK(is_personal IN (0,1))');
      }
      await tx.exec(`CREATE TABLE IF NOT EXISTS ai_user_consents (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        consent_version TEXT NOT NULL,
        provider TEXT NOT NULL,
        accepted_at TEXT NOT NULL
      )`);
      const errors = await tx.prepare('PRAGMA foreign_key_check').all();
      if (errors.length) throw new Error('Migração v10: referências inválidas; transação revertida.');
      await tx.exec('PRAGMA user_version=10');
    });
    currentVersion = 10;
    changed = true;
    console.log('[DB] Migração de consentimento IA e tarefas pessoais v10 concluída.');
  }

  // v11: registro histórico de participantes de solicitações e validação em duas camadas.
  if(currentVersion < 11){
    await backupOnce('before-cosmos-v11');
    await db.transaction(async tx=>{
      await tx.exec(`CREATE TABLE IF NOT EXISTS request_participants (
        request_id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id),
        PRIMARY KEY(request_id,user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_request_participants_user ON request_participants(user_id,request_id);`);
      await tx.prepare('INSERT OR IGNORE INTO request_participants(request_id,user_id) SELECT id,requester_id FROM requests').run();
      await tx.prepare('INSERT OR IGNORE INTO request_participants(request_id,user_id) SELECT id,recipient_id FROM requests').run();
      const columns=new Set((await tx.prepare('PRAGMA table_info(tasks)').all()).map(x=>x.name));
      if(!columns.has('final_validator_id'))
        await tx.exec('ALTER TABLE tasks ADD COLUMN final_validator_id TEXT REFERENCES users(id)');
      const errors=await tx.prepare('PRAGMA foreign_key_check').all();
      if(errors.length)throw new Error('Migração v11: chaves estrangeiras inválidas.');
      await tx.exec('PRAGMA user_version=11');
    });
    currentVersion=11;changed=true;
    console.log('[DB] Migração de encaminhamentos e validação final v11 concluída.');
  }
  return { changed, backup };
}

module.exports = { runMigrations };
