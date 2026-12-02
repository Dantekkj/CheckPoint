'use strict';

const { randomUUID } = require('crypto');

const forbiddenKey = /(password|secret|token|api.?key|totp|code|otpauth|cookie|authorization)/i;

function sanitizeDetails(value, depth = 0) {
  if (depth > 3 || value == null) return value == null ? null : '[omitido]';
  if (typeof value === 'string') return value.slice(0, 300);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 20).map(item => sanitizeDetails(item, depth + 1));
  if (typeof value !== 'object') return String(value).slice(0, 300);
  const clean = {};
  for (const [key, item] of Object.entries(value).slice(0, 30)) {
    if (!forbiddenKey.test(key)) clean[key] = sanitizeDetails(item, depth + 1);
  }
  return clean;
}

async function recordAudit(connection, { actorUserId = null, action, targetType, targetId = null, outcome, details = {} }) {
  const safe = sanitizeDetails(details);
  await connection.prepare(`INSERT INTO admin_audit_events
    (id,actor_user_id,action,target_type,target_id,outcome,details_json,created_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(
    randomUUID(),
    actorUserId,
    String(action).slice(0, 100),
    String(targetType).slice(0, 80),
    targetId == null ? null : String(targetId).slice(0, 160),
    outcome,
    JSON.stringify(safe),
    new Date().toISOString(),
  );
}

module.exports = { recordAudit, sanitizeDetails };
