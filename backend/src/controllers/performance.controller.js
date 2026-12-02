const db = require('../database');
const { scope } = require('./tasks.controller');
const { userScope, PERMISSIONS } = require('../services/authorization');
async function getRanking(req,res,next) {
  try {
    const access = userScope(req.user, 'u', PERMISSIONS.VIEW_METRICS);
    const rows = await db.prepare(`SELECT u.id,u.name,u.avatar,u.position,COUNT(t.id) total_tasks,
      COALESCE(SUM(t.status='approved'),0) approved,
      COALESCE(SUM(t.status IN ('pending','returned','executor_done')),0) in_progress,
      COALESCE(SUM(t.return_count),0) total_returns
      FROM users u LEFT JOIN tasks t ON t.assignee_id=u.id AND COALESCE(t.is_personal,0)=0
      WHERE u.is_active=1 AND u.admission_status='active' AND u.deleted_at IS NULL AND u.role!='guest' AND ${access.sql} GROUP BY u.id ORDER BY approved DESC,u.name`).all(...access.params);
    res.json(rows.map(row=>({ ...row,approval_rate: row.approved + row.total_returns ? Math.round(1000*row.approved/(row.approved+row.total_returns))/10 : 0 })));
  } catch(error) { next(error); }
}
async function getWeeklyStats(req,res,next) {
  try {
    const access = scope(req.user);
    const now = new Date();
    now.setUTCHours(0,0,0,0);
    now.setUTCDate(now.getUTCDate()-((now.getUTCDay()+6)%7)-35);
    const weeks = new Map();
    for (let i=0;i<6;i++) {
      const day = new Date(now); day.setUTCDate(day.getUTCDate()+i*7);
      const week_start = day.toISOString().slice(0,10);
      weeks.set(week_start,{week_start,tasks_done:0,tasks_returned:0,avg_approval_rate:0});
    }
    const since = now.toISOString().slice(0,10);
    const approved = await db.prepare(`SELECT t.completed_at AS at FROM tasks t WHERE ${access.sql} AND t.is_personal=0 AND t.status='approved' AND t.completed_at>=?`).all(...access.params,since);
    const returns = await db.prepare(`SELECT tc.created_at AS at FROM task_comments tc JOIN tasks t ON t.id=tc.task_id WHERE ${access.sql} AND t.is_personal=0 AND tc.type='checkin_val_return' AND tc.created_at>=?`).all(...access.params,since);
    const weekFor = value => {
      const day = new Date(String(value).includes('T') ? value : String(value).replace(' ','T')+'Z');
      if (Number.isNaN(day.getTime())) return null;
      day.setUTCDate(day.getUTCDate()-((day.getUTCDay()+6)%7));
      return weeks.get(day.toISOString().slice(0,10));
    };
    for (const row of approved) { const week = weekFor(row.at); if (week) week.tasks_done++; }
    for (const row of returns) { const week = weekFor(row.at); if (week) week.tasks_returned++; }
    res.json([...weeks.values()].map(week=>({ ...week,avg_approval_rate: week.tasks_done+week.tasks_returned ? Math.round(100*week.tasks_done/(week.tasks_done+week.tasks_returned)) : 0 })));
  } catch(error) { next(error); }
}
module.exports = { getRanking,getWeeklyStats };

