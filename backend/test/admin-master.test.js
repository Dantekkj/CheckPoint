'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const bcrypt = require('bcryptjs');
const WebSocket = require('ws');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'checkpoint-admin-master-'));
process.env.DB_PATH = path.join(temp, 'test.sqlite');
process.env.BACKUP_DIR = path.join(temp, 'backups');
process.env.UPLOAD_DIR = path.join(temp, 'uploads');
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.CHECKPOINT_MASTER_KEY = randomBytes(32).toString('base64');
process.env.NODE_ENV = 'test';
delete process.env.APP_ORIGIN;

const db = require('../src/database');
const { startServer } = require('../src/app');
const { generateTotp } = require('../src/controllers/auth.controller');
const adminController = require('../src/controllers/admin.controller');
const { sanitizeDetails } = require('../src/services/audit');
const { bootstrapFirstAdminMaster } = require('../../scripts/bootstrap-admin-master.cjs');

const password = 'admin-test-password-123';
const adminSecret = 'JBSWY3DPEHPK3PXP';

test('Admin Master: bootstrap explícito, autorização, equipes, step-up e auditoria', async () => {
  const runtime = await startServer({ port: 0, host: '127.0.0.1' });
  const base = `http://127.0.0.1:${runtime.server.address().port}`;
  const sessions = {};
  const sockets = [];

  async function call(route, { user, method = 'GET', body } = {}) {
    const response = await fetch(base + '/api' + route, {
      method,
      headers: {
        ...(user && sessions[user] ? { Cookie: sessions[user] } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    return { status: response.status, data, response };
  }

  async function login(user, loginPassword = password, totpSecret) {
    const result = await call('/auth/login', {
      method: 'POST',
      body: {
        email: `${user}@test.local`,
        password: loginPassword,
        ...(totpSecret ? { totp_code: generateTotp(totpSecret) } : {}),
      },
    });
    assert.equal(result.status, 200);
    const cookie = result.response.headers.get('set-cookie');
    assert.ok(cookie, `login de ${user} deve criar cookie`);
    sessions[user] = cookie.split(';')[0];
    return result;
  }

  async function connect(user) {
    const socket = new WebSocket(base.replace('http', 'ws') + '/ws', { headers: { Cookie: sessions[user], Origin: base } });
    sockets.push(socket);
    const messages = [];
    socket.on('message', raw => messages.push(JSON.parse(raw.toString())));
    await once(socket, 'open');
    return { socket, messages };
  }

  async function invokeDenied(handler, params, body) {
    return new Promise((resolve, reject) => {
      const req = { params, body, user: { id: null } };
      const res = { status() { return this; }, json() { reject(new Error('A operação administrativa deveria ter sido negada.')); } };
      handler(req, res, resolve);
    });
  }

  try {
    assert.ok((await db.prepare('PRAGMA user_version').get()).user_version >= 3);
    const hash = await bcrypt.hash(password, 4);
    const users = [
      ['admin', 'leader', 1, adminSecret],
      ['leader', 'leader', 0, null],
      ['member-a', 'member', 0, null],
      ['member-b', 'member', 0, null],
      ['outsider-a', 'member', 0, null],
      ['outsider-b', 'member', 0, null],
      ['role-target', 'member', 0, null],
    ];
    for (const [id, role, totpEnabled, totpSecret] of users) {
      await db.prepare(`INSERT INTO users(id,name,email,password,role,is_active,totp_enabled,totp_secret)
        VALUES(?,?,?,?,?,1,?,?)`).run(id, id, `${id}@test.local`, hash, role, totpEnabled, totpSecret);
    }

    await assert.rejects(
      bootstrapFirstAdminMaster({ connection: db, email: 'admin@test.local', password, confirmation: 'PROMOVER errado@test.local' }),
      /Confirmação inválida/,
    );
    assert.equal((await db.prepare("SELECT role FROM users WHERE id='admin'").get()).role, 'leader');
    const promoted = await bootstrapFirstAdminMaster({
      connection: db,
      email: 'ADMIN@test.local',
      password,
      confirmation: 'PROMOVER admin@test.local',
    });
    assert.equal(promoted.role, 'admin_master');
    await assert.rejects(
      bootstrapFirstAdminMaster({ connection: db, email: 'leader@test.local', password, confirmation: 'PROMOVER leader@test.local' }),
      /Já existe uma conta Admin Master/,
    );

    const firstFactor = await call('/auth/login', { method: 'POST', body: { email: 'admin@test.local', password } });
    assert.equal(firstFactor.status, 200);
    assert.equal(firstFactor.data.require_2fa, true);
    assert.equal(firstFactor.response.headers.get('set-cookie'), null);
    await login('admin', password, adminSecret);
    for (const id of ['leader', 'member-a', 'outsider-a', 'role-target']) await login(id);

    assert.equal((await call('/admin/overview', { user: 'member-a' })).status, 403);
    assert.equal((await call('/admin/overview', { user: 'leader' })).status, 403);
    const initial = await call('/admin/overview', { user: 'admin' });
    assert.equal(initial.status, 200);
    assert.equal(initial.data.policy.require_2fa_admin_master, true);
    assert.ok(initial.data.users.every(user => user.password === undefined && user.totp_secret === undefined));

    assert.equal((await call('/admin/users/admin/role', { user: 'admin', method: 'PATCH', body: { role: 'member' } })).status, 400);
    assert.equal((await call('/admin/users/admin/status', { user: 'admin', method: 'PATCH', body: { is_active: false } })).status, 400);
    assert.equal((await invokeDenied(adminController.updateRole, { id: 'admin' }, { role: 'member' })).status, 409);
    assert.equal((await invokeDenied(adminController.updateStatus, { id: 'admin' }, { is_active: false })).status, 409);
    assert.equal((await call('/auth/2fa/disable', { user: 'admin', method: 'POST', body: { password } })).status, 409);
    assert.equal((await call('/admin/users/role-target/role', { user: 'admin', method: 'PATCH', body: { role: 'admin_master' } })).status, 409);

    const changed = await call('/admin/users/role-target/role', { user: 'admin', method: 'PATCH', body: { role: 'leader' } });
    assert.equal(changed.status, 200);
    assert.equal(changed.data.role, 'leader');
    assert.equal((await call('/auth/me', { user: 'role-target' })).status, 401);
    assert.equal((await call('/admin/users/role-target/role', { user: 'admin', method: 'PATCH', body: { role: 'member' } })).status, 200);

    const createdTeam = await call('/admin/teams', { user: 'admin', method: 'POST', body: { name: 'Equipe Órbita', description: 'Escopo controlado de teste.' } });
    assert.equal(createdTeam.status, 201);
    const teamId = createdTeam.data.id;
    for (const [id, membershipRole] of [['leader', 'leader'], ['member-a', 'member'], ['member-b', 'member']]) {
      const assigned = await call(`/admin/teams/${teamId}/members/${id}`, { user: 'admin', method: 'PUT', body: { membership_role: membershipRole } });
      assert.equal(assigned.status, 200);
    }

    const scopedTask = await call('/tasks', {
      user: 'leader', method: 'POST',
      body: { title: 'Entrega da equipe', assignee_id: 'member-a', validator_id: 'member-b' },
    });
    assert.equal(scopedTask.status, 201);
    assert.equal((await call('/tasks', {
      user: 'leader', method: 'POST',
      body: { title: 'Tentativa fora do escopo', assignee_id: 'outsider-a', validator_id: 'member-a' },
    })).status, 403);
    const scopedLeaderSocket = await connect('leader');
    const outsideTask = await call('/tasks', {
      user: 'admin', method: 'POST',
      body: { title: 'Entrega externa', assignee_id: 'outsider-a', validator_id: 'outsider-b' },
    });
    assert.equal(outsideTask.status, 201);
    const leaderTasks = (await call('/tasks', { user: 'leader' })).data;
    assert.ok(leaderTasks.some(task => task.id === scopedTask.data.id));
    assert.ok(!leaderTasks.some(task => task.id === outsideTask.data.id));
    const adminTasks = (await call('/tasks', { user: 'admin' })).data;
    assert.ok(adminTasks.some(task => task.id === scopedTask.data.id));
    assert.ok(adminTasks.some(task => task.id === outsideTask.data.id));
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.ok(!scopedLeaderSocket.messages.some(message => message.type === 'task_created' && message.data.id === outsideTask.data.id));
    assert.equal((await call('/search?q=outsider-a', { user: 'leader' })).data.users.length, 0);
    assert.ok(!(await call('/performance/ranking', { user: 'leader' })).data.some(user => user.id === 'outsider-a'));

    assert.equal((await call(`/admin/teams/${teamId}/members/leader`, { user: 'admin', method: 'DELETE' })).status, 200);
    assert.ok(await db.prepare("SELECT 1 AS found FROM leader_scope_state WHERE user_id='leader'").get());
    const afterRemoval = (await call('/tasks', { user: 'leader' })).data;
    assert.ok(!afterRemoval.some(task => task.id === scopedTask.data.id));
    assert.ok(!afterRemoval.some(task => task.id === outsideTask.data.id));

    await db.prepare("UPDATE auth_sessions SET authenticated_at='2000-01-01T00:00:00.000Z',second_factor_at='2000-01-01T00:00:00.000Z' WHERE user_id='admin'").run();
    await db.prepare("UPDATE users SET totp_last_used_step=NULL WHERE id='admin'").run();
    assert.equal((await call('/admin/policies', { user: 'admin', method: 'PATCH', body: { require_2fa_leaders: true } })).status, 403);
    const reauthenticated = await call('/auth/reauthenticate', {
      user: 'admin', method: 'POST', body: { password, totp_code: generateTotp(adminSecret) },
    });
    assert.equal(reauthenticated.status, 200);
    assert.equal((await call('/admin/policies', { user: 'admin', method: 'PATCH', body: { require_2fa_leaders: true } })).status, 200);

    const finalOverview = await call('/admin/overview', { user: 'admin' });
    assert.equal(finalOverview.status, 200);
    assert.equal(finalOverview.data.policy.require_2fa_leaders, true);
    assert.ok(finalOverview.data.audit.some(event => event.action === 'admin.bootstrap.first' && event.outcome === 'success'));
    assert.ok(finalOverview.data.audit.some(event => event.action === 'admin.user.role.update' && event.outcome === 'denied'));
    assert.doesNotMatch(JSON.stringify(finalOverview.data.audit), /"(?:password|secret|token|totp|otpauth)"\s*:/i);
    assert.deepEqual(sanitizeDetails({ password: 'never', nested: { apiKey: 'never', allowed: 'ok' } }), { nested: { allowed: 'ok' } });
    assert.equal((await db.prepare('PRAGMA foreign_key_check').all()).length, 0);
  } finally {
    for (const socket of sockets) socket.terminate();
    await runtime.close();
    const resolved = path.resolve(temp);
    if (!resolved.startsWith(path.resolve(os.tmpdir()) + path.sep + 'checkpoint-admin-master-')) throw new Error('Unsafe test cleanup target');
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});
