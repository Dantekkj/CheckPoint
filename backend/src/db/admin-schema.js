'use strict';

module.exports = [
  `CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    description TEXT,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS team_members (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    membership_role TEXT NOT NULL DEFAULT 'member' CHECK (membership_role IN ('member','leader')),
    added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    added_at TEXT NOT NULL,
    PRIMARY KEY (team_id,user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS leader_scope_state (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    is_scoped INTEGER NOT NULL DEFAULT 1 CHECK (is_scoped=1),
    configured_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    configured_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS organization_policies (
    id INTEGER PRIMARY KEY CHECK (id=1),
    require_2fa_admin_master INTEGER NOT NULL DEFAULT 1 CHECK (require_2fa_admin_master=1),
    require_2fa_leaders INTEGER NOT NULL DEFAULT 0 CHECK (require_2fa_leaders IN (0,1)),
    ai_enabled INTEGER NOT NULL DEFAULT 0 CHECK (ai_enabled IN (0,1)),
    ai_privacy_approved INTEGER NOT NULL DEFAULT 0 CHECK (ai_privacy_approved IN (0,1)),
    ai_provider TEXT NOT NULL DEFAULT 'gemini',
    ai_model TEXT NOT NULL DEFAULT 'gemini-2.5-flash',
    ai_api_key_encrypted TEXT,
    ai_transcription_enabled INTEGER NOT NULL DEFAULT 1 CHECK (ai_transcription_enabled IN (0,1)),
    ai_last_tested_at TEXT,
    ai_last_test_status TEXT,
    ai_last_test_message TEXT,
    updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admin_audit_events (
    id TEXT PRIMARY KEY,
    actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT,
    outcome TEXT NOT NULL CHECK (outcome IN ('success','denied','failed')),
    details_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members(user_id,membership_role)',
  'CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_events(created_at DESC)',
];
