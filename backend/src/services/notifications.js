'use strict';

const { randomUUID } = require('crypto');
const db = require('../database');

async function getPreferences(userId) {
  const row = await db.prepare('SELECT preferences FROM user_preferences WHERE user_id = ?').get(userId);
  try { return row ? JSON.parse(row.preferences) : {}; } catch { return {}; }
}
async function notify(userIds, event, app) {
  const records = [];
  for (const userId of [...new Set(userIds.filter(Boolean))]) {
    const prefs = await getPreferences(userId);
    const group = event.resource === 'messages' ? 'messages' : event.resource;
    if (prefs.notifications === false || prefs.notifications?.[group] === false) continue;
    const row = {
      id: randomUUID(), user_id: userId, type: event.type, title: event.title,
      body: event.body || '', resource: event.resource || null, resource_id: event.resource_id || null,
      is_read: 0, created_at: new Date().toISOString()
    };
    const saved = await db.prepare(`INSERT OR IGNORE INTO notifications
      (id,user_id,type,title,body,resource,resource_id,dedupe_key,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(row.id, row.user_id, row.type, row.title, row.body, row.resource, row.resource_id,
        event.dedupe_key ? `${userId}:${event.dedupe_key}` : null, row.created_at);
    if (saved.changes) {
      records.push(row);
      app?.locals?.broadcast?.({ type: 'notification_created', data: row }, [userId]);
    }
  }
  return records;
}
async function remindUpcoming(user) {
  const tasks = await db.prepare(`SELECT id,title,due_date FROM tasks WHERE status != 'approved'
    AND (assignee_id = ? OR validator_id = ?) AND due_date >= date('now') AND due_date <= date('now','+2 days')`)
    .all(user.id, user.id);
  for (const task of tasks) await notify([user.id], {
    type: 'due_soon', title: 'Prazo próximo', body: task.title,
    resource: 'tasks', resource_id: task.id, dedupe_key: `due:${task.id}:${task.due_date}`
  });
}
module.exports = { notify, getPreferences, remindUpcoming };
