'use strict';

module.exports = [
  `CREATE TABLE IF NOT EXISTS totp_setup_challenges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
    secret_encrypted TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts>=0),
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(user_id,session_id)
  )`,
  `CREATE TABLE IF NOT EXISTS totp_recovery_codes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    used_at TEXT
  )`,
  'CREATE INDEX IF NOT EXISTS idx_totp_setup_expiry ON totp_setup_challenges(expires_at)',
  'CREATE INDEX IF NOT EXISTS idx_totp_recovery_available ON totp_recovery_codes(user_id,used_at)',
];
