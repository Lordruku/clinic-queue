// Доменные тесты очереди: выдача, счётчики, вызовы, no-show, дерево, приоритеты.
import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { runMigrations } from '../server/db/init';
import { setupDemoCatalog, DEMO_CATALOG } from '../server/db/demo-catalog';
import { MIGRATION_001 } from '../server/db/migrations/001_initial';
import { defaultSettings, saveSettings, getSettings, validateSettingsPatch, publicSettings } from '../server/services/settings';
import { issueTicket, callNext, completeAndCallNext, markNoShow, requeue, completeTicket, startServing, expireNoShows, recall, ensureBusinessDayTx } from '../server/services/queue';
import { createReason, moveReason, patchReason, conflict, effectiveTree } from '../server/services/catalog';
import { runIdempotent } from '../server/routes/helpers';
import { uuid, nowMs } from '../server/util/time';
import type { Db } from '../server/db/connection';
import type { Actor } from '../server/services/queue';

function makeDb(): Db {
  const db = new Database(':memory:') as Db;
  runMigrations(db);
  db.pragma('foreign_keys = ON');
  saveSettings(db, defaultSettings());
  return db;
}

function seedCatalog(db: Db) {
  const now = nowMs();
  const svcA = uuid();
  const svcB = uuid();
  db.prepare('INSERT INTO services (id, name, prefix, enabled, default_duration_sec, version, created_at, updated_at) VALUES (?,?,?,1,300,1,?,?)').run(svcA, 'Консультация', 'А', now, now);
  db.prepare('INSERT INTO services (id, name, prefix, enabled, default_duration_sec, version, created_at, updated_at) VALUES (?,?,?,1,300,1,?,?)').run(svcB, 'Документы', 'Б', now, now);
  const win1 = uuid();
  const win2 = uuid();
  db.prepare('INSERT INTO windows (id, number, enabled, version, created_at, updated_at) VALUES (?,\'1\',1,1,?,?)').run(win1, now, now);
  db.prepare('INSERT INTO windows (id, number, enabled, version, created_at, updated_at) VALUES (?,\'2\',1,1,?,?)').run(win2, now, now);
  db.prepare('INSERT INTO window_services (window_id, service_id) VALUES (?,?),(?,?)').run(win1, svcA, win1, svcB);
  db.prepare('INSERT INTO window_services (window_id, service_id) VALUES (?,?)').run(win2, svcB);
  const root = createReason(db, { parentId: null, nodeType: 'category', serviceId: null, title: 'Корень' });
  const actionA = createReason(db, { parentId: root.id, nodeType: 'action', serviceId: svcA, title: 'Консультация' });
  const actionB = createReason(db, { parentId: root.id, nodeType: 'action', serviceId: svcB, title: 'Документы' });
  const bag = getSettings(db);
  bag.display.windowIds = [win1, win2];
  saveSettings(db, bag);
  return { svcA, svcB, win1, win2, root, actionA, actionB };
}

function seedOperator(db: Db, windowId: string): { actor: Actor; sessionHash: string } {
  const id = uuid();
  const now = nowMs();
  db.prepare(
    `INSERT INTO users (id, login, display_name, password_hash, role, capabilities_json, window_id, enabled, must_change_password, created_at, updated_at)
     VALUES (?,?,?,'x','operator','[]',?,1,0,?,?)`,
  ).run(id, 'op-' + id.slice(0, 4), 'Оператор ' + id.slice(0, 4), windowId, now, now);
  return { actor: { userId: id, displayName: 'op', isAdmin: false }, sessionHash: 'sess-' + id };
}

function claim(db: Db, windowId: string, op: { actor: Actor; sessionHash: string }): void {
  db.prepare(
    `INSERT INTO operator_leases (window_id, user_id, session_hash, expires_at) VALUES (?,?,?,?)
     ON CONFLICT(window_id) DO UPDATE SET user_id=excluded.user_id, session_hash=excluded.session_hash, expires_at=excluded.expires_at`,
  ).run(windowId, op.actor.userId, op.sessionHash, nowMs() + 60_000);
}

test('выдача: нумерация А-001, А-002 без дублей', () => {
  const db = makeDb();
  const { actionA } = seedCatalog(db);
  const r1 = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
  const r2 = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
  assert.equal(r1.issued.displayNumber, 'А-001');
  assert.equal(r2.issued.displayNumber, 'А-002');
  assert.equal(r1.issued.position, 1);
  assert.equal(r2.issued.position, 2);
});

test('идемпотентность: повтор ключа возвращает тот же талон, другое тело — 409', () => {
  const db = makeDb();
  const { actionA, actionB } = seedCatalog(db);
  const out1 = runIdempotent(db, 'issue', 'key-1', 'hash-a', 3600_000, () => issueTicket(db, { source: 'kiosk', reasonId: actionA.id }).issued);
  const out2 = runIdempotent(db, 'issue', 'key-1', 'hash-a', 3600_000, () => issueTicket(db, { source: 'kiosk', reasonId: actionB.id }).issued);
  assert.equal(out1.replay, false);
  assert.equal(out2.replay, true);
  assert.equal(out2.result.displayNumber, 'А-001');
  assert.throws(() => runIdempotent(db, 'issue', 'key-1', 'hash-B', 3600_000, () => issueTicket(db, { source: 'kiosk', reasonId: actionB.id }).issued), (err: unknown) => (err as { code: string }).code === 'IDEMPOTENCY_MISMATCH');
  // счётчик не израсходован повторно
  const count = (db.prepare('SELECT COUNT(*) AS c FROM tickets').get() as { c: number }).c;
  assert.equal(count, 1);
});

test('выдача через отключённый предок запрещена; киоск-дерево скрывает поддерево', () => {
  const db = makeDb();
  const { root, actionA, actionB } = seedCatalog(db);
  patchReason(db, root.id, { enabled: false });
  assert.throws(() => issueTicket(db, { source: 'kiosk', reasonId: actionA.id }), (err: unknown) => (err as { code: string }).code === 'DISABLED');
  const tree = effectiveTree(db);
  assert.deepEqual(tree.map((n) => n.id).sort(), [].sort());
  patchReason(db, root.id, { enabled: true });
  const tree2 = effectiveTree(db);
  assert.ok(tree2.some((n) => n.id === actionA.id) && tree2.some((n) => n.id === actionB.id));
});

test('дерево: цикл при перемещении запрещён', () => {
  const db = makeDb();
  const c1 = createReason(db, { parentId: null, nodeType: 'category', serviceId: null, title: 'C1' });
  const c2 = createReason(db, { parentId: c1.id, nodeType: 'category', serviceId: null, title: 'C2' });
  const c2fresh = db.prepare('SELECT version FROM reasons WHERE id = ?').get(c2.id) as { version: number };
  assert.throws(() => moveReason(db, c1.id, c2.id, null, c2fresh.version), (err: unknown) => (err as { code: string }).code === 'CYCLE');
});

test('два окна получают разные талоны; повторный вызов в занятое окно — 409', () => {
  const db = makeDb();
  const { actionA, actionB, win1, win2 } = seedCatalog(db);
  issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
  issueTicket(db, { source: 'kiosk', reasonId: actionB.id });
  issueTicket(db, { source: 'kiosk', reasonId: actionB.id });
  const op1 = seedOperator(db, win1);
  const op2 = seedOperator(db, win2);
  claim(db, win1, op1);
  claim(db, win2, op2);
  const c1 = callNext(db, win1, op1.actor);
  const c2 = callNext(db, win2, op2.actor);
  assert.ok(c1.ticket && c2.ticket);
  assert.notEqual(c1.ticket.id, c2.ticket.id);
  assert.equal(c1.ticket.status, 'called');
  assert.throws(() => callNext(db, win1, op1.actor), (err: unknown) => (err as { code: string }).code === 'WINDOW_BUSY');
});

test('окно 2 не берёт услугу чужого окна', () => {
  const db = makeDb();
  const { actionA, win2 } = seedCatalog(db);
  issueTicket(db, { source: 'kiosk', reasonId: actionA.id }); // только услуга А
  const op = seedOperator(db, win2);
  claim(db, win2, op);
  const res = callNext(db, win2, op.actor);
  assert.equal(res.ticket, null); // очередь услуги Б пуста
});

test('no-show по дедлайну освобождает окно; requeue возвращает в конец очереди', () => {
  const db = makeDb();
  const { actionA, win1 } = seedCatalog(db);
  const bag = getSettings(db);
  bag.queue.noShowSec = 15;
  saveSettings(db, bag);
  const t1 = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
  const t2 = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
  const op = seedOperator(db, win1);
  claim(db, win1, op);
  const call = callNext(db, win1, op.actor);
  assert.equal(call.ticket?.id, t1.issued.ticketId);
  // форсируем просрочку
  db.prepare('UPDATE tickets SET no_show_deadline = ? WHERE id = ?').run(nowMs() - 1000, t1.issued.ticketId);
  expireNoShows(db);
  const row1 = db.prepare('SELECT status, window_id FROM tickets WHERE id = ?').get(t1.issued.ticketId) as { status: string; window_id: string | null };
  assert.equal(row1.status, 'no_show');
  assert.equal(row1.window_id, null);
  requeue(db, t1.issued.ticketId, op.actor);
  const row1b = db.prepare('SELECT status, queue_entered_at FROM tickets WHERE id = ?').get(t1.issued.ticketId) as { status: string; queue_entered_at: number };
  const row2 = db.prepare('SELECT queue_entered_at FROM tickets WHERE id = ?').get(t2.issued.ticketId) as { queue_entered_at: number };
  assert.equal(row1b.status, 'waiting');
  assert.ok(row1b.queue_entered_at >= row2.queue_entered_at); // встал в конец
  const call2 = callNext(db, win1, op.actor);
  assert.equal(call2.ticket?.id, t2.issued.ticketId); // следующим ушёл более старый t2
});

test('completeAndCallNext: завершает текущий талон и сразу вызывает следующего', () => {
  const db = makeDb();
  const { actionA, win1 } = seedCatalog(db);
  const t1 = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
  const t2 = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
  const op = seedOperator(db, win1);
  claim(db, win1, op);

  callNext(db, win1, op.actor);
  startServing(db, t1.issued.ticketId, op.actor);

  const res = completeAndCallNext(db, win1, t1.issued.ticketId, op.actor);
  assert.ok(res.ticket);
  assert.equal(res.ticket?.id, t2.issued.ticketId);
  assert.equal(res.ticket?.status, 'called');

  const row1 = db.prepare('SELECT status, window_id FROM tickets WHERE id = ?').get(t1.issued.ticketId) as { status: string; window_id: string | null };
  assert.equal(row1.status, 'done');
  assert.equal(row1.window_id, null);

  const row2 = db.prepare('SELECT status, window_id FROM tickets WHERE id = ?').get(t2.issued.ticketId) as { status: string; window_id: string | null };
  assert.equal(row2.status, 'called');
  assert.equal(row2.window_id, win1);
});

test('completeAndCallNext: при пустой очереди завершает талон и освобождает окно', () => {
  const db = makeDb();
  const { actionA, win1 } = seedCatalog(db);
  const t1 = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
  const op = seedOperator(db, win1);
  claim(db, win1, op);

  callNext(db, win1, op.actor);
  startServing(db, t1.issued.ticketId, op.actor);

  const res = completeAndCallNext(db, win1, t1.issued.ticketId, op.actor);
  assert.equal(res.ticket, null);
  assert.equal(res.call, undefined);
  assert.deepEqual(res.envelopes.map(e => e.type), ['ticket.updated', 'queue.changed', 'window.updated']);
  assert.equal(res.envelopes[2].payload.windowId, win1);

  const row1 = db.prepare('SELECT status, window_id FROM tickets WHERE id = ?').get(t1.issued.ticketId) as { status: string; window_id: string | null };
  assert.equal(row1.status, 'done');
  assert.equal(row1.window_id, null);
});

test('полный цикл called → serving → done освобождает окно', () => {
  const db = makeDb();
  const { actionA, win1 } = seedCatalog(db);
  const t = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
  const op = seedOperator(db, win1);
  claim(db, win1, op);
  callNext(db, win1, op.actor);
  startServing(db, t.issued.ticketId, op.actor);
  completeTicket(db, t.issued.ticketId, op.actor);
  const row = db.prepare('SELECT status, window_id FROM tickets WHERE id = ?').get(t.issued.ticketId) as { status: string; window_id: string | null };
  assert.equal(row.status, 'done');
  assert.equal(row.window_id, null);
  // окно свободно
  const again = callNext(db, win1, op.actor);
  assert.equal(again.ticket, null);
});

test('recall: лимит повторов и cooldown', () => {
  const db = makeDb();
  const { actionA, win1 } = seedCatalog(db);
  const bag = getSettings(db);
  bag.queue.recallLimit = 1;
  bag.queue.recallCooldownSec = 0;
  saveSettings(db, bag);
  const t = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
  const op = seedOperator(db, win1);
  claim(db, win1, op);
  callNext(db, win1, op.actor);
  recall(db, t.issued.ticketId, op.actor); // 1-й повтор ок
  assert.throws(() => recall(db, t.issued.ticketId, op.actor), (err: unknown) => ['RECALL_LIMIT', 'RECALL_COOLDOWN'].includes((err as { code: string }).code));
});

test('смена суток отменяет вчерашние активные талоны', () => {
  const db = makeDb();
  const { actionA } = seedCatalog(db);
  const t = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
  db.prepare('UPDATE tickets SET business_date = ? WHERE id = ?').run('2000-01-01', t.issued.ticketId);
  const envelopes = ensureBusinessDayTx(db, '2000-01-02');
  const row = db.prepare('SELECT status, cancel_reason FROM tickets WHERE id = ?').get(t.issued.ticketId) as { status: string; cancel_reason: string };
  assert.equal(row.status, 'cancelled');
  assert.equal(row.cancel_reason, 'day_rollover');
  assert.ok(envelopes.some((e) => e.type === 'system.day-changed'));
});

test('приоритет идёт раньше FIFO', () => {
  const db = makeDb();
  const { actionA, win1 } = seedCatalog(db);
  issueTicket(db, { source: 'kiosk', reasonId: actionA.id }); // А-001 обычный
  issueTicket(db, { source: 'kiosk', reasonId: actionA.id, priority: 10 }); // А-002 приоритет
  const op = seedOperator(db, win1);
  claim(db, win1, op);
  const call = callNext(db, win1, op.actor);
  assert.equal(call.ticket?.displayNumber, 'А-002');
});

test('unhandled: вызов талона чужой услуги — SERVICE_MISMATCH', () => {
  const db = makeDb();
  const { actionA, actionB, win2 } = seedCatalog(db);
  const t = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
  issueTicket(db, { source: 'kiosk', reasonId: actionB.id });
  const op = seedOperator(db, win2);
  claim(db, win2, op);
  const { callTicket } = require('../server/services/queue') as typeof import('../server/services/queue');
  assert.throws(() => callTicket(db, win2, t.issued.ticketId, 'тест', op.actor), (err: unknown) => (err as { code: string }).code === 'SERVICE_MISMATCH');
});

void conflict;
test('HTTP admin create window/user и print: SQL, идемпотентность, конфликт тела', async () => {
  const { buildApp } = await import('../server/app');
  const { loadConfig } = await import('../server/config');
  const { EventBus } = await import('../server/services/events');
  const { PrintService } = await import('../server/printing/print-service');
  const { createDriver } = await import('../server/printing/drivers/mock-driver');
  const { createSession, SESSION_COOKIE } = await import('../server/security/sessions');
  const db = makeDb();
  const { actionA, win1 } = seedCatalog(db);
  const op = seedOperator(db, win1);
  db.prepare("UPDATE users SET role='admin', must_change_password=0 WHERE id=?").run(op.actor.userId);
  const session = createSession(db, op.actor.userId, 60_000);
  const bus = new EventBus();
  const print = new PrintService(db, createDriver('mock'), bus);
  const app = await buildApp({ config: loadConfig(), db, bus, print, webRoot: process.cwd() + '/dist/web' });
  try {
    const adminHeaders = { cookie: `${SESSION_COOKIE}=${session.token}`, 'x-csrf-token': session.csrfToken };
    const service = await app.inject({ method: 'POST', url: '/api/admin/services', headers: adminHeaders, payload: { name: 'Приоритетная', prefix: 'ТСТ', basePriority: 30 } });
    assert.equal(service.statusCode, 200);
    assert.equal(service.json().basePriority, 30);
    const edited = await app.inject({ method: 'PATCH', url: '/api/admin/services/' + service.json().id, headers: adminHeaders, payload: { basePriority: 0 } });
    assert.equal(edited.json().basePriority, 0);
    for (const basePriority of [-1, 101, 1.5, '30', null]) {
      for (const [method, url] of [['POST', '/api/admin/services'], ['PATCH', '/api/admin/services/' + service.json().id]] as const) {
        const invalid = await app.inject({ method, url, headers: adminHeaders, payload: { name: 'Тест', prefix: 'ТСТ', basePriority } });
        assert.equal(invalid.statusCode, 400);
      }
    }
    const window = await app.inject({ method: 'POST', url: '/api/admin/windows', headers: adminHeaders, payload: { number: '99' } });
    assert.equal(window.statusCode, 200);
    assert.equal(window.json().number, '99');
    const user = await app.inject({ method: 'POST', url: '/api/admin/users', headers: adminHeaders, payload: { login: 'regression', password: 'Regression123', windowId: window.json().id } });
    assert.equal(user.statusCode, 200);
    const stored = db.prepare('SELECT enabled, must_change_password, window_id FROM users WHERE id=?').get(user.json().id) as { enabled: number; must_change_password: number; window_id: string };
    assert.equal(stored.enabled, 1);
    assert.equal(stored.must_change_password, 1);
    assert.equal(stored.window_id, window.json().id);
    const ticket = issueTicket(db, { source: 'kiosk', reasonId: actionA.id }).issued;
    const headers = { cookie: `${SESSION_COOKIE}=${session.token}`, 'x-csrf-token': session.csrfToken, 'idempotency-key': 'print-regression' };
    const payload = { ticketId: ticket.ticketId, copies: 1 };
    const first = await app.inject({ method: 'POST', url: '/print', headers, payload });
    const replay = await app.inject({ method: 'POST', url: '/print', headers, payload });
    assert.equal(first.statusCode, 202);
    assert.equal(replay.statusCode, 202);
    assert.equal(first.json().jobId, replay.json().jobId);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM print_jobs').get() as { n: number }).n, 1);
    const mismatch = await app.inject({ method: 'POST', url: '/print', headers, payload: { ...payload, copies: 2 } });
    assert.equal(mismatch.statusCode, 409);
    assert.equal(mismatch.json().error.code, 'IDEMPOTENCY_MISMATCH');
    // Исключённые запросы не расходуют общий бюджет IP, даже сверх 2000/мин.
    for (let i = 0; i < 2001; i++) {
      assert.equal((await app.inject({ url: '/api/admin/settings', headers: adminHeaders })).statusCode, 200);
      assert.equal((await app.inject('/health/ready')).statusCode, 200);
    }
    // Анонимный API по-прежнему ограничен; отдельный IP изолирует счётчик теста.
    const remoteAddress = '192.0.2.10';
    for (let i = 0; i < 2000; i++) {
      assert.equal((await app.inject({ url: '/api/public/config', remoteAddress })).statusCode, 200);
    }
    const globalLimited = await app.inject({ url: '/api/public/config', remoteAddress });
    assert.equal(globalLimited.statusCode, 429);
    assert.equal(globalLimited.json().error.code, 'RATE_LIMIT');
    for (const url of ['/health/ready', '/health/live', '/api/public/favicon', '/admin']) {
      assert.equal((await app.inject({ url, remoteAddress })).statusCode, 200);
    }
    assert.equal((await app.inject({ url: '/api/admin/settings', headers: adminHeaders, remoteAddress })).statusCode, 200);
    for (let i = 0; i < 6; i++) {
      const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { login: 'missing', password: 'incorrect' } });
      assert.equal(login.statusCode, i < 5 ? 401 : 429);
      if (i === 5) assert.equal(login.json().error.code, 'RATE_LIMIT');
    }
    for (let i = 0; i < 20; i++) {
      const issued = await app.inject({ method: 'POST', url: '/api/tickets', headers: { 'idempotency-key': `rate-test-${i}` }, payload: { reasonId: actionA.id } });
      assert.equal(issued.statusCode, 200);
    }
    const limited = await app.inject({ method: 'POST', url: '/api/tickets', headers: { 'idempotency-key': 'rate-over-limit' }, payload: { reasonId: actionA.id } });
    assert.equal(limited.statusCode, 429);
    assert.equal(limited.json().error.code, 'RATE_LIMIT');

  } finally {
    await app.close();
    await print.stop();
    db.close();
  }
});

for (const [label, ageMinutes, manualPriority, expectedLong] of [
  ['fresh fast-track ticket is called before long visit', 0, 0, false],
  ['aging: long visit after 20 min overtakes fresh fast-track ticket', 20, 0, true],
  ['manual priority stacks with aging score', 11, 10, true],
  ['aging cap at 50 preserves manual priority 100', 120, 100, true],
] as const) {
  test(label, () => {
    const db = makeDb();
    try {
      const { win1 } = seedCatalog(db);
      setupDemoCatalog(db);
      const long = issueTicket(db, { source: 'desk', reasonId: 'demo-action-consult-initial', priority: manualPriority === 10 ? 10 : 0 });
      const fast = issueTicket(db, { source: 'kiosk', reasonId: 'demo-action-express-certificate' });
      db.prepare('UPDATE tickets SET queue_entered_at=?, priority=? WHERE id=?').run(nowMs() - ageMinutes * 60000, manualPriority, long.issued.ticketId);
      const op = seedOperator(db, win1);
      claim(db, win1, op);
      assert.equal(callNext(db, win1, op.actor).ticket?.id, expectedLong ? long.issued.ticketId : fast.issued.ticketId);
    } finally { db.close(); }
  });
}

test('demo catalog: tree, prefixes, windows, and idempotent re-seed without losing history', () => {
  const db = makeDb();
  try {
    const { win1, win2, actionA } = seedCatalog(db);
    const old = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
    setupDemoCatalog(db);
    const tree = effectiveTree(db);
    assert.deepEqual(tree.filter(n => n.parentId === null).map(n => n.title), ['Medical Consultations', 'Express & Certificates']);
    for (const root of tree.filter(n => n.parentId === null)) {
      assert.equal(root.nodeType, 'category');
      assert.equal(tree.filter(n => n.parentId === root.id).length, 4);
    }
    for (const item of DEMO_CATALOG) {
      const node = tree.find(n => n.id === 'demo-action-' + item.key)!;
      assert.equal(node.confirmationText, item.confirmation);
      const svc = db.prepare('SELECT base_priority, default_duration_sec FROM services WHERE id=?').get(node.serviceId) as { base_priority: number; default_duration_sec: number };
      assert.equal(svc.base_priority, item.priority);
      assert.equal(svc.default_duration_sec, item.duration);
      for (const win of [win1, win2]) assert.ok(db.prepare('SELECT 1 FROM window_services WHERE window_id=? AND service_id=?').get(win, node.serviceId));
      assert.equal(issueTicket(db, { source: 'kiosk', reasonId: node.id }).issued.displayNumber, item.prefix + '-001');
    }
    setupDemoCatalog(db);
    assert.equal(effectiveTree(db).length, 10);
    assert.ok(db.prepare('SELECT id FROM tickets WHERE id=?').get(old.issued.ticketId));
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    assert.equal(issueTicket(db, { source: 'kiosk', reasonId: 'demo-action-consult-initial' }).issued.displayNumber, 'MC-002');
  } finally { db.close(); }
});

test('aging is capped at 50 points even after two hours', () => {
  const db = makeDb();
  try {
    const { win1 } = seedCatalog(db);
    setupDemoCatalog(db);
    const long = issueTicket(db, { source: 'kiosk', reasonId: 'demo-action-consult-initial' });
    const fast = issueTicket(db, { source: 'kiosk', reasonId: 'demo-action-express-certificate' });
    db.prepare('UPDATE tickets SET queue_entered_at=? WHERE id=?').run(nowMs() - 120 * 60000, long.issued.ticketId);
    db.prepare('UPDATE tickets SET priority=30 WHERE id=?').run(fast.issued.ticketId);
    const op = seedOperator(db, win1);
    claim(db, win1, op);
    assert.equal(callNext(db, win1, op.actor).ticket?.id, fast.issued.ticketId);
  } finally { db.close(); }
});

test('fresh install seeds demo medical catalog and 8 services across both windows', async () => {
  const { seed } = await import('../server/db/init');
  const { loadConfig } = await import('../server/config');
  const db = makeDb();
  try {
    seed(db, { ...loadConfig(), bootstrapAdminPassword: 'TestBootstrap123' });
    assert.equal(effectiveTree(db).length, 10);
    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM window_services').get() as { c: number }).c, 16);
    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM services WHERE enabled=1').get() as { c: number }).c, 8);
  } finally { db.close(); }
});

test('ETA использует длительность приёма в секундах, а не историческое ожидание', async () => {
  const { computeQueueView, currentBusinessDate } = await import('../server/services/queue');
  const db = makeDb();
  try {
    const { actionA, win1 } = seedCatalog(db);
    const op = seedOperator(db, win1);
    claim(db, win1, op);
    const now = nowMs();
    // Пять пациентов ждали час, но обслуживались ровно две минуты.
    for (let i = 0; i < 5; i++) {
      const t = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
      db.prepare("UPDATE tickets SET status='done', created_at=?, serving_at=?, finished_at=? WHERE id=?")
        .run(now - 3720000, now - 120000, now, t.issued.ticketId);
    }
    const first = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
    const second = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
    let view = computeQueueView(db, currentBusinessDate(db), getSettings(db));
    assert.equal(view.positions.get(first.issued.ticketId)?.etaSec, 0);
    assert.equal(view.positions.get(second.issued.ticketId)?.etaSec, 120);
    callNext(db, win1, op.actor);
    startServing(db, first.issued.ticketId, op.actor);
    db.prepare('UPDATE tickets SET serving_at=? WHERE id=?').run(nowMs() - 60000, first.issued.ticketId);
    view = computeQueueView(db, currentBusinessDate(db), getSettings(db));
    assert.ok(Math.abs((view.positions.get(second.issued.ticketId)?.etaSec ?? 0) - 60) <= 1);
  } finally { db.close(); }
});

test('recall отдаёт время последнего вызова для кулдауна после перезагрузки', () => {
  const db = makeDb();
  try {
    const { actionA, win1 } = seedCatalog(db);
    const op = seedOperator(db, win1); claim(db, win1, op);
    const t = issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
    callNext(db, win1, op.actor);
    assert.throws(() => recall(db, t.issued.ticketId, op.actor), (err: unknown) => (err as {code: string}).code === 'RECALL_COOLDOWN');
    db.prepare('UPDATE calls SET created_at=? WHERE ticket_id=?').run(nowMs()-11000,t.issued.ticketId);
    const repeated = recall(db, t.issued.ticketId, op.actor);
    assert.ok(repeated.ticket?.lastCallAt && repeated.ticket.lastCallAt >= nowMs()-1000);
    assert.throws(() => recall(db, t.issued.ticketId, op.actor), (err: unknown) => (err as {code: string}).code === 'RECALL_COOLDOWN');
  } finally { db.close(); }
});

for (const scenario of ['enabled', 'disabled', 'global-off', 'browser', 'both', 'failure'] as const) {
  test(`HTTP kiosk autoPrint: ${scenario}`, async () => {
    const { buildApp } = await import('../server/app');
    const { loadConfig } = await import('../server/config');
    const { EventBus } = await import('../server/services/events');
    const { PrintService } = await import('../server/printing/print-service');
    const { MockDriver } = await import('../server/printing/drivers/mock-driver');
    const db = makeDb();
    const { actionA } = seedCatalog(db);
    const settings = getSettings(db);
    if (scenario === 'disabled') settings.kiosk.autoPrint = false;
    if (scenario === 'global-off') settings.print.enabled = false;
    assert.equal(settings.kiosk.printMethod, 'server');
    if (scenario === 'browser' || scenario === 'both') settings.kiosk.printMethod = scenario;
    saveSettings(db, settings);
    const bus = new EventBus();
    const print = new PrintService(db, new MockDriver(), bus);
    if (scenario === 'failure') print.enqueue = () => { throw new Error('printer offline'); };
    const app = await buildApp({ config: loadConfig(), db, bus, print, webRoot: process.cwd() + '/dist/web' });
    try {
      const options = { method: 'POST' as const, url: '/api/tickets', headers: { 'idempotency-key': `auto-${scenario}` }, payload: { reasonId: actionA.id, source: 'kiosk' } };
      const first = await app.inject(options);
      assert.equal(first.statusCode, 200);
      assert.ok(first.json().ticketId);
      const replay = await app.inject(options);
      assert.equal(replay.statusCode, 200);
      assert.equal(first.json().ticketId, replay.json().ticketId);
      const n = (db.prepare('SELECT COUNT(*) AS n FROM print_jobs').get() as { n: number }).n;
      assert.equal(n, (scenario === 'enabled' || scenario === 'both') ? 1 : 0);
      assert.equal(first.json().autoPrint, scenario === 'enabled' || scenario === 'both');
      if (scenario === 'enabled') {
        assert.equal(first.json().printJobId, replay.json().printJobId);
        const doc = JSON.parse((db.prepare('SELECT document_json FROM print_jobs').get() as { document_json: string }).document_json);
        assert.equal(doc.position, 1);
        const reprint = { method: 'POST' as const, url: `/api/tickets/${first.json().ticketId}/reprint`, headers: { authorization: `Bearer ${first.json().trackingToken}`, 'idempotency-key': 'repeat-one' }, payload: {} };
        assert.equal((await app.inject({ ...reprint, headers: { 'idempotency-key': 'no-token' } })).statusCode, 401);
        assert.equal((await app.inject({ ...reprint, headers: { ...reprint.headers, authorization: 'Bearer invalid' } })).statusCode, 404);
        const repeated = await app.inject(reprint);
        assert.equal(repeated.statusCode, 202);
        assert.equal((await app.inject(reprint)).json().jobId, repeated.json().jobId);
        assert.equal((db.prepare('SELECT COUNT(*) AS n FROM print_jobs').get() as { n: number }).n, 2);
      }
      const config = (await app.inject({ method: 'GET', url: '/api/public/config' })).json().settings;
      assert.equal(config.kiosk.autoPrint, settings.kiosk.autoPrint);
      assert.equal(config.print.enabled, settings.print.enabled);
      assert.equal(config.print.devicePath, undefined);
    } finally {
      await app.close();
      await print.stop();
      db.close();
    }
  });
}

test('ESC/POS: кириллица, крупный номер, импульс и отрезка', async () => {
  const { escposReceipt } = await import('../server/printing/drivers/escpos-driver');
  const bytes = escposReceipt({ organization: 'Очередь', number: 'МП-001', service: 'Услуга', reason: null, issuedAt: 0, position: 1, etaText: '5 мин', footer: 'Спасибо' });
  assert.deepEqual([...bytes.subarray(0, 2)], [27, 64]);
  assert.ok(bytes.includes(Buffer.from([0x8c, 0x8f, 45, 48, 48, 49])));
  assert.ok(bytes.includes(Buffer.from([27, 112, 0, 50, 250])));
  assert.deepEqual([...bytes.subarray(-4)], [29, 86, 66, 0]);
});

test('Windows bootstrap: два окна, четыре учётные записи, пароли и повторный seed', async () => {
  const { seed } = await import('../server/db/init');
  const { loadConfig } = await import('../server/config');
  const { verifyPassword } = await import('../server/security/passwords');
  for (const custom of [null, 'CustomAdmin456']) {
    const db = makeDb();
    try {
      const config = { ...loadConfig(), bootstrapAdminPassword: custom };
      const creds = seed(db, config);
      assert.ok(creds);
      const users = db.prepare(`SELECT u.*, w.number AS window_number FROM users u LEFT JOIN windows w ON w.id=u.window_id ORDER BY login`).all() as {
        login: string; password_hash: string; role: string; capabilities_json: string; window_number: string | null; must_change_password: number; display_name: string;
      }[];
      assert.equal(users.length, 4);
      const passwords: Record<string, string> = {admin: custom ?? 'admin123', operator1: 'operator123', operator2: 'operator123', desk1: 'desk123'};
      for (const user of users) {
        assert.equal(verifyPassword(passwords[user.login], user.password_hash), true);
        assert.equal(user.must_change_password, 0);
      }
      assert.equal(users.find(u => u.login === 'admin')!.role, 'admin');
      assert.equal(users.find(u => u.login === 'operator1')!.window_number, '1');
      assert.equal(users.find(u => u.login === 'operator2')!.window_number, '2');
      assert.equal(users.find(u => u.login === 'operator1')!.display_name, 'Window 1 Operator');
      assert.equal(users.find(u => u.login === 'operator2')!.display_name, 'Window 2 Operator');
      const desk = users.find(u => u.login === 'desk1')!;
      assert.equal(desk.window_number, null);
      assert.deepEqual(JSON.parse(desk.capabilities_json), ['desk.issue', 'desk.priority']);
      assert.equal(seed(db, { ...config, bootstrapAdminPassword: 'ShouldNotReset' }), null);
      assert.deepEqual(db.prepare(`SELECT u.*, w.number AS window_number FROM users u LEFT JOIN windows w ON w.id=u.window_id ORDER BY login`).all(), users);
    } finally { db.close(); }
  }
});


test('HTTP: изменение только названия окна сохраняется, передаётся в снимки и аудит', async () => {
  const { buildApp } = await import('../server/app');
  const { loadConfig } = await import('../server/config');
  const { EventBus } = await import('../server/services/events');
  const { PrintService } = await import('../server/printing/print-service');
  const { createDriver } = await import('../server/printing/drivers/mock-driver');
  const { createSession, SESSION_COOKIE } = await import('../server/security/sessions');
  const db = makeDb();
  const { win1 } = seedCatalog(db);
  const op = seedOperator(db, win1);
  db.prepare("UPDATE users SET role='admin' WHERE id=?").run(op.actor.userId);
  const session = createSession(db, op.actor.userId, 60_000);
  const bus = new EventBus();
  const print = new PrintService(db, createDriver('mock'), bus);
  const app = await buildApp({ config: loadConfig(), db, bus, print, webRoot: process.cwd() + '/dist/web' });
  const headers = { cookie: `${SESSION_COOKIE}=${session.token}`, 'x-csrf-token': session.csrfToken };
  try {
    const response = await app.inject({ method: 'PATCH', url: `/api/admin/windows/${win1}`, headers, payload: { name: '  Касса  ', version: 1 } });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().name, 'Касса');
    assert.equal(response.json().number, '1');
    assert.equal(response.json().version, 2);
    const stored = db.prepare('SELECT name, number FROM windows WHERE id=?').get(win1) as { name: string; number: string };
    assert.deepEqual(stored, { name: 'Касса', number: '1' });
    const audit = db.prepare("SELECT before_json, after_json, actor_user_id FROM audit WHERE action='window.patch' AND entity_id=?").get(win1) as { before_json: string; after_json: string; actor_user_id: string };
    assert.equal(JSON.parse(audit.before_json).name, null);
    assert.equal(JSON.parse(audit.after_json).name, 'Касса');
    assert.equal(audit.actor_user_id, op.actor.userId);
    const list = (await app.inject({ method: 'GET', url: '/api/admin/windows', headers })).json();
    assert.equal(list.items.find((w: { id: string }) => w.id === win1).name, 'Касса');
    const snapshot = (await app.inject({ method: 'GET', url: '/api/staff/snapshot', headers })).json();
    assert.equal(snapshot.windows.find((w: { window: { id: string } }) => w.window.id === win1).window.name, 'Касса');
    for (const style of ['classic', 'arrow']) {
      const bag = getSettings(db); bag.display.style = style as 'classic' | 'arrow'; saveSettings(db, bag);
      const display = (await app.inject({ method: 'GET', url: '/api/public/display' })).json();
      assert.equal(display.style, style);
      assert.equal(display.slots.find((slot: { windowId: string }) => slot.windowId === win1).windowName, 'Касса');
    }
    const initial = (await app.inject({ method: 'GET', url: '/api/admin/settings', headers })).json();
    const template = { ticketDesign: 'ultra', headerText: '  Центр  ', subHeaderText: '  Филиал  ', customText: '  Паспорт  ', footer: '', paperWidth: '58mm', showService: false, showReason: true, showDateTime: false, showPosition: true, showEta: false };
    const saved = await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers, payload: { settings: { print: template }, versions: { print: initial.versions.print } } });
    assert.equal(saved.statusCode, 200);
    const reloaded = (await app.inject({ method: 'GET', url: '/api/admin/settings', headers })).json().settings.print;
    const publicPrint = (await app.inject({ method: 'GET', url: '/api/public/config' })).json().settings.print;
    for (const [field, value] of Object.entries(template)) {
      assert.equal(reloaded[field], typeof value === 'string' ? value.trim() : value);
      assert.equal(publicPrint[field], reloaded[field]);
    }
    const outdated = await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers, payload: { settings: { print: { headerText: 'Другой' } }, versions: { print: initial.versions.print } } });
    assert.equal(outdated.statusCode, 409);
    for (const patch of [{ ticketDesign: 'invalid' }, { ticketDesign: null }, { ticketDesign: 1 }, { showEta: 'false' }, { headerText: 'x'.repeat(301) }, { customText: null }]) {
      const invalid = await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers, payload: { settings: { print: patch } } });
      assert.equal(invalid.statusCode, 400);
    }
    assert.equal(getSettings(db).print.headerText, 'Центр');
    const stale = await app.inject({ method: 'PATCH', url: `/api/admin/windows/${win1}`, headers, payload: { name: 'Терапевт', version: 1 } });
    assert.equal(stale.statusCode, 409);
    const cleared = await app.inject({ method: 'PATCH', url: `/api/admin/windows/${win1}`, headers, payload: { name: null, version: 2 } });
    assert.equal(cleared.statusCode, 200);
    assert.equal(cleared.json().name, null);
  } finally { await app.close(); await print.stop(); db.close(); }
});

test('Шаблон печати: валидация, сохранение, публичные поля и снимок задания', async () => {
  const { EventBus } = await import('../server/services/events');
  const { PrintService } = await import('../server/printing/print-service');
  const { createDriver } = await import('../server/printing/drivers/mock-driver');
  const db = makeDb();
  const { actionA } = seedCatalog(db);
  const print = new PrintService(db, createDriver('mock'), new EventBus());
  try {
    const defaults = defaultSettings();
    for (const field of ['showService', 'showReason', 'showDateTime', 'showPosition', 'showEta'] as const) {
      assert.equal(defaults.print[field], true);
      for (const value of ['false', 0, null]) assert.throws(() => validateSettingsPatch(defaults, { print: { [field]: value } }), /boolean/);
    }
    for (const field of ['headerText', 'subHeaderText', 'footer', 'customText'] as const) {
      assert.throws(() => validateSettingsPatch(defaults, { print: { [field]: 'x'.repeat(301) } }), /300/);
      assert.throws(() => validateSettingsPatch(defaults, { print: { [field]: 123 } }), /string/);
      assert.equal(validateSettingsPatch(defaults, { print: { [field]: '  ' } }).print[field], '');
      assert.equal(validateSettingsPatch(defaults, { print: { [field]: 'x'.repeat(300) } }).print[field].length, 300);
    }
    const template = { ticketDesign: 'ultra', headerText: '  Мой офис  ', subHeaderText: '  Филиал  ', customText: '  Приготовьте паспорт  ', footer: '', showService: false, showReason: false, showDateTime: false, showPosition: false, showEta: false, paperWidth: '58mm' };
    saveSettings(db, validateSettingsPatch(getSettings(db), { print: template }));
    const settings = getSettings(db);
    const publicPrint = publicSettings(settings).print;
    assert.equal(publicPrint.headerText, 'Мой офис');
    assert.equal(publicPrint.subHeaderText, 'Филиал');
    assert.equal(publicPrint.customText, 'Приготовьте паспорт');
    for (const field of ['showService', 'showReason', 'showDateTime', 'showPosition', 'showEta'] as const) assert.equal(publicPrint[field], false);
    assert.equal('devicePath' in publicPrint, false);
    const ticket = issueTicket(db, { source: 'kiosk', reasonId: actionA.id }).issued;
    const job = print.enqueue(ticket.ticketId, 1, { userId: null, kind: 'kiosk' });
    const doc = JSON.parse((db.prepare('SELECT document_json FROM print_jobs WHERE id=?').get(job.jobId) as { document_json: string }).document_json);
    for (const field of Object.keys(template)) assert.equal(doc[field], settings.print[field as keyof typeof settings.print]);
    saveSettings(db, defaults);
    assert.equal(JSON.parse((db.prepare('SELECT document_json FROM print_jobs WHERE id=?').get(job.jobId) as { document_json: string }).document_json).headerText, 'Мой офис');
    // Старые записи настроек получают новые значения по умолчанию.
    db.prepare("UPDATE settings SET value_json=? WHERE key='print'").run(JSON.stringify({ enabled: true, driver: 'mock', paperWidth: '80mm', footer: 'Подвал' }));
    assert.equal(getSettings(db).print.headerText, '');
    assert.equal(getSettings(db).print.showEta, true);
  } finally { await print.stop(); db.close(); }
});

test('ESC/POS: кастомный заголовок, состав чека, ширина и совместимость', async () => {
  const { escposReceipt } = await import('../server/printing/drivers/escpos-driver');
  const doc = { organization: 'Organization', headerText: 'Custom header', subHeaderText: 'Branch', number: 'M-001', service: 'Service name', reason: 'Reason title', issuedAt: 0, position: 7, etaText: 'ETA value', customText: 'Bring passport', footer: 'Footer' };
  const included = escposReceipt(doc);
  for (const text of ['Custom header', 'Branch', 'M-001', 'Service name', 'Reason title', 'ETA value', 'Bring passport', 'Footer', new Date(0).toLocaleString('en-US')]) assert.ok(included.includes(Buffer.from(text)), text);
  assert.equal(included.includes(Buffer.from('Organization')), false);
  const hidden = escposReceipt({ ...doc, showService: false, showReason: false, showDateTime: false, showPosition: false, showEta: false, paperWidth: '58mm' });
  for (const text of ['Service name', 'Reason title', 'ETA value', new Date(0).toLocaleString('en-US')]) assert.equal(hidden.includes(Buffer.from(text)), false, text);
  assert.equal(hidden.includes(Buffer.from('Position')), false);
  for (const text of ['Custom header', 'Branch', 'Bring passport', 'Footer', '-'.repeat(32)]) assert.ok(hidden.includes(Buffer.from(text)), text);
  assert.equal(hidden.includes(Buffer.from('-'.repeat(48))), false);
  assert.ok(hidden.includes(Buffer.from([27, 112, 0, 50, 250])));
  assert.deepEqual([...hidden.subarray(-4)], [29, 86, 66, 0]);
  const fallback = escposReceipt({ ...doc, headerText: '', subHeaderText: '', customText: '', position: null, etaText: null });
  assert.ok(fallback.includes(Buffer.from('Organization')));
  assert.ok(fallback.includes(Buffer.from('Service name')));
  assert.equal(fallback.includes(Buffer.from('Branch')), false);
  assert.equal(fallback.includes(Buffer.from('Bring passport')), false);
});

function continuousFixture() {
  const db = makeDb();
  const catalog = seedCatalog(db);
  const op = seedOperator(db, catalog.win1);
  claim(db, catalog.win1, op);
  const current = issueTicket(db, { source: 'kiosk', reasonId: catalog.actionA.id }).issued.ticketId;
  callNext(db, catalog.win1, op.actor);
  startServing(db, current, op.actor);
  return { db, ...catalog, op, current };
}

for (const order of ['fifo', 'priority', 'basePriority', 'aging', 'service-filter'] as const) {
  test(`continuous: выбор следующего — ${order}`, () => {
    const { db, win1, win2, svcB, actionA, actionB, op, current } = continuousFixture();
    try {
      const first = issueTicket(db, { source: 'kiosk', reasonId: actionA.id }).issued.ticketId;
      const second = issueTicket(db, { source: 'kiosk', reasonId: actionB.id, priority: order === 'priority' || order === 'aging' ? 10 : 0 }).issued.ticketId;
      if (order === 'basePriority') db.prepare('UPDATE services SET base_priority=20 WHERE id=?').run(svcB);
      if (order === 'aging') db.prepare('UPDATE tickets SET queue_entered_at=? WHERE id=?').run(nowMs() - 20 * 60_000, first);
      if (order === 'service-filter') db.prepare('DELETE FROM window_services WHERE window_id=? AND service_id=?').run(win1, svcB);
      const result = completeAndCallNext(db, win1, current, op.actor);
      assert.equal(result.ticket?.id, order === 'priority' || order === 'basePriority' ? second : first);
      const done = db.prepare('SELECT status, window_id, finished_at, version FROM tickets WHERE id=?').get(current) as { status: string; window_id: string | null; finished_at: number; version: number };
      assert.equal(done.status, 'done'); assert.equal(done.window_id, null); assert.equal(done.version, 4); assert.ok(done.finished_at > 0);
      assert.equal(result.call?.callId, (db.prepare('SELECT id FROM calls WHERE ticket_id=?').get(result.ticket!.id) as { id: string }).id);
      assert.deepEqual(result.envelopes.map(e => e.type), ['ticket.updated', 'queue.changed', 'call.announced', 'ticket.updated', 'queue.changed', 'window.updated']);
      assert.equal(result.envelopes[0].payload.status, 'done');
      assert.equal(result.envelopes[3].payload.status, 'called');
      assert.equal((db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE window_id=? AND status IN ('called','serving')").get(win1) as { n: number }).n, 1);
      assert.throws(() => completeAndCallNext(db, win1, current, op.actor), (e: unknown) => (e as { code: string }).code === 'BAD_STATE');
      // Другое окно не может повторно получить уже вызванный талон.
      const other = seedOperator(db, win2); claim(db, win2, other);
      const otherCall = callNext(db, win2, other.actor);
      assert.notEqual(otherCall.ticket?.id, result.ticket?.id);
    } finally { db.close(); }
  });
}

for (const failure of ['called', 'wrong-window', 'no-lease', 'expired', 'other-user', 'other-session', 'disabled', 'missing'] as const) {
  test(`continuous: запрет без изменения данных — ${failure}`, () => {
    const { db, win1, win2, actionA, op, current } = continuousFixture();
    try {
      issueTicket(db, { source: 'kiosk', reasonId: actionA.id });
      if (failure === 'called') db.prepare("UPDATE tickets SET status='called' WHERE id=?").run(current);
      if (failure === 'wrong-window') { const other = seedOperator(db, win2); claim(db, win2, other); }
      if (failure === 'no-lease') db.prepare('DELETE FROM operator_leases WHERE window_id=?').run(win1);
      if (failure === 'expired') db.prepare('UPDATE operator_leases SET expires_at=0 WHERE window_id=?').run(win1);
      if (failure === 'other-user') claim(db, win1, seedOperator(db, win1));
      if (failure === 'disabled') db.prepare('UPDATE windows SET enabled=0 WHERE id=?').run(win1);
      const before = ['tickets', 'calls', 'audit', 'events'].map(table => db.prepare(`SELECT * FROM ${table}`).all());
      assert.throws(() => completeAndCallNext(db, failure === 'wrong-window' ? win2 : win1, failure === 'missing' ? uuid() : current, { ...op.actor, isAdmin: failure === 'wrong-window', sessionHash: failure === 'other-session' ? 'wrong-session' : undefined }));
      assert.deepEqual(['tickets', 'calls', 'audit', 'events'].map(table => db.prepare(`SELECT * FROM ${table}`).all()), before);
    } finally { db.close(); }
  });
}

test('continuous: ошибка вызова откатывает завершение, аудит, события и ключ; повтор после исправления успешен', () => {
  const { db, win1, actionA, op, current } = continuousFixture();
  try {
    const next = issueTicket(db, { source: 'kiosk', reasonId: actionA.id }).issued.ticketId;
    const before = ['tickets', 'calls', 'audit', 'events', 'idempotency_keys'].map(table => db.prepare(`SELECT * FROM ${table}`).all());
    db.exec("CREATE TRIGGER fail_next BEFORE INSERT ON calls BEGIN SELECT RAISE(ABORT, 'injected failure'); END");
    const run = () => runIdempotent(db, 'continuous-test', 'rollback-key', current, 60_000, () => completeAndCallNext(db, win1, current, op.actor));
    assert.throws(run, /injected failure/);
    assert.deepEqual(['tickets', 'calls', 'audit', 'events', 'idempotency_keys'].map(table => db.prepare(`SELECT * FROM ${table}`).all()), before);
    db.exec('DROP TRIGGER fail_next');
    const first = run(); const replay = run();
    assert.equal(first.result.ticket?.id, next); assert.equal(first.replay, false); assert.equal(replay.replay, true);
    assert.deepEqual(replay.result, JSON.parse(JSON.stringify(first.result)));
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM calls WHERE ticket_id=?').get(next) as { n: number }).n, 1);
  } finally { db.close(); }
});

test('continuous HTTP + WS: валидация, безопасность, конкурентные запросы, replay и доставка на табло', { timeout: 10_000 }, async () => {
  const { buildApp } = await import('../server/app');
  const { loadConfig } = await import('../server/config');
  const { EventBus } = await import('../server/services/events');
  const { PrintService } = await import('../server/printing/print-service');
  const { MockDriver } = await import('../server/printing/drivers/mock-driver');
  const { createSession, SESSION_COOKIE } = await import('../server/security/sessions');
  const { sha256 } = await import('../server/util/time');
  const { db, win1, win2, actionA, op, current } = continuousFixture();
  const next = issueTicket(db, { source: 'kiosk', reasonId: actionA.id }).issued.ticketId;
  const session = createSession(db, op.actor.userId, 60_000);
  db.prepare('UPDATE operator_leases SET session_hash=? WHERE window_id=?').run(sha256(session.token), win1);
  const bus = new EventBus(); const print = new PrintService(db, new MockDriver(), bus);
  const app = await buildApp({ config: loadConfig(), db, bus, print, webRoot: process.cwd() + '/dist/web' });
  await app.ready();
  const ws = await app.injectWS('/ws');
  const events: { type: string; payload?: { callId?: string; ticketNumber?: string } }[] = [];
  ws.on('message', data => events.push(JSON.parse(data.toString())));
  const snapshot = new Promise<void>(resolve => ws.on('message', data => { if (JSON.parse(data.toString()).type === 'state.snapshot') resolve(); }));
  ws.send(JSON.stringify({ type: 'subscribe', panel: 'display' }));
  await snapshot;
  const headers = { cookie: `${SESSION_COOKIE}=${session.token}`, 'x-csrf-token': session.csrfToken, 'idempotency-key': 'continuous-http-key' };
  const options = { method: 'POST' as const, url: `/api/windows/${win1}/complete-and-call-next`, headers, payload: { ticketId: current } };
  try {
    assert.equal((await app.inject({ ...options, headers: {} })).statusCode, 401);
    assert.equal((await app.inject({ ...options, headers: { ...headers, 'x-csrf-token': 'bad' } })).statusCode, 403);
    assert.equal((await app.inject({ ...options, headers: { ...headers, origin: 'https://evil.example' } })).statusCode, 403);
    for (const key of ['', 'short', 'x'.repeat(65)]) assert.equal((await app.inject({ ...options, headers: { ...headers, 'idempotency-key': key } })).statusCode, 400);
    for (const ticketId of [null, '', '   ', 123, {}, []]) assert.equal((await app.inject({ ...options, payload: { ticketId } })).statusCode, 400);
    const announced = new Promise<void>(resolve => ws.on('message', data => { if (JSON.parse(data.toString()).type === 'call.announced') resolve(); }));
    const [first, replay] = await Promise.all([app.inject(options), app.inject(options)]);
    assert.equal(first.statusCode, 200); assert.equal(replay.statusCode, 200);
    assert.equal(first.json().replay, false); assert.equal(replay.json().replay, true);
    assert.equal(first.json().ticket.id, next); assert.equal(first.json().call.callId, replay.json().call.callId);
    await announced;
    await new Promise(resolve => setImmediate(resolve));
    const calls = events.filter(e => e.type === 'call.announced');
    assert.equal(calls.length, 1); assert.equal(calls[0].payload?.callId, first.json().call.callId);
    assert.ok(events.some(e => e.type === 'window.updated'));
    const staff = (await app.inject({ method: 'GET', url: '/api/staff/snapshot', headers })).json();
    assert.equal(staff.windows.find((w: { window: { id: string } }) => w.window.id === win1).activeTicket.id, next);
    assert.equal(staff.windows.find((w: { window: { id: string } }) => w.window.id === win1).leaseOwner.userId, op.actor.userId);
    assert.equal((await app.inject({ ...options, payload: { ticketId: next } })).json().error.code, 'IDEMPOTENCY_MISMATCH');
    assert.equal((await app.inject({ ...options, headers: { ...headers, 'idempotency-key': 'different-request-key' } })).json().error.code, 'BAD_STATE');
    // Replay не даёт доступ после потери lease или из другой сессии.
    db.prepare("UPDATE operator_leases SET session_hash='other-session' WHERE window_id=?").run(win1);
    assert.equal((await app.inject(options)).json().error.code, 'WINDOW_TAKEN');
    db.prepare('DELETE FROM operator_leases WHERE window_id=?').run(win1);
    assert.equal((await app.inject(options)).json().error.code, 'NO_LEASE');
    assert.equal((await app.inject({ ...options, url: `/api/windows/${win2}/complete-and-call-next` })).statusCode, 409);
  } finally { ws.terminate(); await app.close(); await print.stop(); db.close(); }
});

test('continuous SQLite race: два соединения завершают свои талоны и не делят один следующий', { timeout: 10_000 }, async () => {
  const { Worker } = await import('node:worker_threads');
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { db, win1, win2, actionB, op, current } = continuousFixture();
  const dir = await mkdtemp(path.join(tmpdir(), 'operator-race-'));
  const file = path.join(dir, 'race.sqlite');
  const other = seedOperator(db, win2); claim(db, win2, other);
  const otherCurrent = issueTicket(db, { source: 'kiosk', reasonId: actionB.id }).issued.ticketId;
  callNext(db, win2, other.actor); startServing(db, otherCurrent, other.actor);
  const next = issueTicket(db, { source: 'kiosk', reasonId: actionB.id }).issued.ticketId;
  await db.backup(file);
  const gate = new SharedArrayBuffer(4);
  const workers: import('node:worker_threads').Worker[] = [];
  let ready = 0;
  try {
    const results = await Promise.all([
      { windowId: win1, current, actor: op.actor },
      { windowId: win2, current: otherCurrent, actor: other.actor },
    ].map(input => new Promise<{ ticket: { id: string } | null }>((resolve, reject) => {
      const worker = new Worker(`
        const { parentPort, workerData } = require('node:worker_threads');
        const Database = require(workerData.databaseModule);
        const { completeAndCallNext } = require(workerData.queueModule);
        const db = new Database(workerData.file);
        db.pragma('busy_timeout = 5000'); db.pragma('foreign_keys = ON');
        const gate = new Int32Array(workerData.gate);
        parentPort.postMessage('ready');
        Atomics.wait(gate, 0, 0);
        try { parentPort.postMessage(completeAndCallNext(db, workerData.windowId, workerData.current, workerData.actor)); }
        finally { db.close(); }
      `, { eval: true, workerData: { ...input, file, gate, databaseModule: require.resolve('better-sqlite3'), queueModule: require.resolve('../server/services/queue') } });
      workers.push(worker);
      worker.on('error', reject);
      worker.on('message', message => {
        if (message !== 'ready') { resolve(message); return; }
        if (++ready === 2) { Atomics.store(new Int32Array(gate), 0, 1); Atomics.notify(new Int32Array(gate), 0, 2); }
      });
    })));
    assert.equal(results.filter(r => r.ticket?.id === next).length, 1);
    assert.equal(results.filter(r => r.ticket === null).length, 1);
    const stored = new Database(file);
    try {
      assert.equal((stored.prepare("SELECT COUNT(*) AS n FROM tickets WHERE status='done'").get() as { n: number }).n, 2);
      assert.equal((stored.prepare('SELECT COUNT(*) AS n FROM calls WHERE ticket_id=?').get(next) as { n: number }).n, 1);
      assert.equal((stored.prepare("SELECT COUNT(*) AS n FROM tickets WHERE status='called'").get() as { n: number }).n, 1);
    } finally { stored.close(); }
  } finally {
    await Promise.all(workers.map(w => w.terminate())); db.close();
    // Сохраняем временные файлы: на сервере запрещено удаление.
  }
});


test('SystemDriver: Windows Unicode, copies, printer isolation and Unix arguments', async () => {
  const { systemPrintCommand } = await import('../server/printing/drivers/system-driver');
  const printer = "Чековый ' ; Stop-Process";
  const win = systemPrintCommand('win32', 2, printer);
  assert.equal(win.command, 'powershell.exe');
  const script = Buffer.from(win.args.at(-1)!, 'base64').toString('utf16le');
  assert.match(script, /InputEncoding.*UTF8/);
  assert.match(script, /\$i -lt 2/);
  assert.match(script, /Out-Printer -Name \$env:QUEUE_SYSTEM_PRINTER/);
  assert.ok(!script.includes(printer));
  const def = systemPrintCommand('win32', 1);
  assert.ok(!Buffer.from(def.args.at(-1)!, 'base64').toString('utf16le').includes('-Name'));
  assert.deepEqual(systemPrintCommand('linux', 3, printer), { command: 'lpr', args: ['-P', printer, '-#', '3'] });
});

test('HTTP: operator dashboard isolates operators and business days; favicon upload/reset/permissions', async () => {
  const { buildApp } = await import('../server/app');
  const { loadConfig } = await import('../server/config');
  const { EventBus } = await import('../server/services/events');
  const { PrintService } = await import('../server/printing/print-service');
  const { createDriver } = await import('../server/printing/drivers/mock-driver');
  const { createSession, SESSION_COOKIE } = await import('../server/security/sessions');
  const db = makeDb();
  const { win1, win2, actionA, actionB, svcA, svcB } = seedCatalog(db);
  const op = seedOperator(db, win1), other = seedOperator(db, win2);
  claim(db, win1, op); claim(db, win2, other);
  const issue = (reasonId: string) => issueTicket(db, { source: 'kiosk', reasonId }).issued;
  const finish = (reasonId: string, windowId: string, actor: Actor, seconds: number) => {
    const t = issue(reasonId); callNext(db, windowId, actor); startServing(db, t.ticketId, actor); completeTicket(db, t.ticketId, actor);
    db.prepare('UPDATE tickets SET serving_at=finished_at-? WHERE id=?').run(seconds*1000,t.ticketId); return t;
  };
  finish(actionA.id, win1, op.actor, 60);
  finish(actionB.id, win1, op.actor, 180);
  finish(actionB.id, win2, other.actor, 900);
  const old = finish(actionA.id, win1, op.actor, 900);
  db.prepare("UPDATE tickets SET business_date='2000-01-01' WHERE id=?").run(old.ticketId);
  const absent = issue(actionA.id); callNext(db, win1, op.actor); markNoShow(db, absent.ticketId, op.actor);
  const waiting = issue(actionA.id); issue(actionB.id); issue(actionB.id);
  db.prepare('UPDATE tickets SET queue_entered_at=? WHERE id=?').run(Date.now()-125000, waiting.ticketId);
  const session = createSession(db, op.actor.userId, 60_000);
  const headers = { cookie: `${SESSION_COOKIE}=${session.token}`, 'x-csrf-token': session.csrfToken };
  const bus = new EventBus(); const print = new PrintService(db, createDriver('mock'), bus);
  const app = await buildApp({ config: loadConfig(), db, bus, print, webRoot: process.cwd() + '/dist/web' });
  try {
    assert.equal((await app.inject('/api/operator/stats')).statusCode, 401);
    const res = await app.inject({ url: '/api/operator/stats', headers }); assert.equal(res.statusCode,200);
    const stats = res.json();
    assert.equal(stats.queue.totalWaiting,3); assert.ok(stats.queue.longestWaitSec>=125);
    assert.equal(stats.queue.byService.find((x: {serviceId: string}) => x.serviceId===svcA).count,1);
    assert.equal(stats.queue.byService.find((x: {serviceId: string}) => x.serviceId===svcB).count,2);
    assert.equal(stats.shift.totalCompleted,2); assert.equal(stats.shift.totalNoShow,1); assert.equal(stats.shift.avgServiceSec,120);
    assert.equal(stats.shift.recentTickets.length,2); assert.equal(stats.shift.byService.length,2);
    assert.equal((await app.inject({ method:'POST',url:'/api/admin/favicon',headers,payload:{reset:true} })).statusCode,403);
    db.prepare("UPDATE users SET must_change_password=1 WHERE id=?").run(op.actor.userId);
    assert.equal((await app.inject({ url:'/api/operator/stats',headers })).statusCode,403);
    db.prepare("UPDATE users SET role='admin', must_change_password=0 WHERE id=?").run(op.actor.userId);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="red" d="M0 0h32v32H0z"/></svg>';
    const payload = {dataUrl:'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64')};
    assert.equal((await app.inject({ method:'POST',url:'/api/admin/favicon',payload })).statusCode,401);
    assert.equal((await app.inject({ method:'POST',url:'/api/admin/favicon',headers:{...headers,'x-csrf-token':'bad'},payload })).statusCode,403);
    const upload = await app.inject({ method:'POST',url:'/api/admin/favicon',headers,payload }); assert.equal(upload.statusCode,200);
    assert.match(upload.json().faviconUrl,/^\/api\/public\/favicon\?v=/);
    for (const url of ['/api/public/favicon','/favicon.ico']) {
      const icon = await app.inject(url); assert.equal(icon.statusCode,200); assert.match(icon.headers['content-type']!,/image\/svg\+xml/); assert.equal(icon.body,svg); assert.equal(icon.headers['cache-control'],'no-cache');
    }
    assert.equal(getSettings(db).organization.faviconUrl,upload.json().faviconUrl);
    for (const dataUrl of ['data:image/png;base64,Ym9ndXM=', 'data:image/svg+xml;base64,'+Buffer.from('<svg><script>alert(1)</script></svg>').toString('base64')]) {
      assert.equal((await app.inject({method:'POST',url:'/api/admin/favicon',headers,payload:{dataUrl}})).statusCode,400);
    }
    const reset = await app.inject({method:'POST',url:'/api/admin/favicon',headers,payload:{reset:true}}); assert.equal(reset.statusCode,200);
    assert.notEqual(reset.json().faviconUrl,upload.json().faviconUrl);
    assert.notEqual((await app.inject('/favicon.ico')).body,svg);
  } finally { await app.close(); db.close(); }
});

test('operator stats: empty shift, automatic no-show and requeue use current waiting time', async () => {
  const { operatorStats } = await import('../server/services/operator-stats');
  const db = makeDb();
  try {
    const { win1, actionA } = seedCatalog(db); const op = seedOperator(db, win1); claim(db,win1,op);
    const empty = operatorStats(db,op.actor.userId);
    assert.deepEqual(empty.queue,{totalWaiting:0,longestWaitSec:null,byService:[]});
    assert.equal(empty.shift.avgServiceSec,null); assert.equal(empty.shift.totalCompleted,0);
    const t = issueTicket(db,{source:'kiosk',reasonId:actionA.id}).issued;
    callNext(db,win1,op.actor);
    db.prepare('UPDATE tickets SET no_show_deadline=? WHERE id=?').run(Date.now()-1000,t.ticketId);
    expireNoShows(db);
    assert.equal(operatorStats(db,op.actor.userId).shift.totalNoShow,1);
    requeue(db,t.ticketId,op.actor);
    db.prepare('UPDATE tickets SET created_at=? WHERE id=?').run(Date.now()-3600000,t.ticketId);
    const stats=operatorStats(db,op.actor.userId);
    assert.equal(stats.shift.totalNoShow,0); assert.equal(stats.queue.totalWaiting,1); assert.ok(stats.queue.longestWaitSec!<5);
  } finally { db.close(); }
});


test('ticket designs: validation, persistence and legacy defaults', () => {
  const db = makeDb();
  try {
    for (const ticketDesign of ['standard', 'compact', 'ultra'] as const) {
      saveSettings(db, validateSettingsPatch(getSettings(db), { print: { ticketDesign } }));
      assert.equal(getSettings(db).print.ticketDesign, ticketDesign);
      assert.equal(publicSettings(getSettings(db)).print.ticketDesign, ticketDesign);
    }
    for (const ticketDesign of ['invalid', '', null, 1, ['ultra'], {}]) {
      assert.throws(() => validateSettingsPatch(getSettings(db), { print: { ticketDesign } }), /ticketDesign/);
    }
    db.prepare("UPDATE settings SET value_json='{}' WHERE key='print'").run();
    assert.equal(getSettings(db).print.ticketDesign, 'compact');
  } finally { db.close(); }
});

test('receipt designs: ESC/POS size, feed, line spacing and system text', async () => {
  const { escposReceipt } = await import('../server/printing/drivers/escpos-driver');
  const { systemReceipt } = await import('../server/printing/drivers/system-driver');
  const doc = { organization: 'Clinic', number: 'A-001', service: 'Consultation', reason: 'First visit', issuedAt: 0, position: 3, etaText: '15 min', footer: 'Thank you', subHeaderText: 'Branch', customText: 'Bring passport' };
  for (const paperWidth of ['58mm', '80mm'] as const) {
    const bytes = (['standard', 'compact', 'ultra'] as const).map(ticketDesign => escposReceipt({ ...doc, paperWidth, ticketDesign }));
    assert.ok(bytes[2].length < bytes[1].length && bytes[1].length < bytes[0].length);
    assert.ok(bytes[2].length < bytes[0].length * 0.65);
    for (const [i, feed] of [3, 2, 1].entries()) {
      assert.deepEqual(bytes[i].subarray(-4 - feed), Buffer.from([...Array(feed).fill(10), 29, 86, 66, 0]));
    }
    assert.ok(bytes[2].includes(Buffer.from([29, 33, 17])));
    assert.ok(bytes[2].includes(Buffer.from([27, 51, 24])));
    const text = systemReceipt({ ...doc, paperWidth, ticketDesign: 'ultra' });
    assert.ok(!text.includes('---') && !text.includes('\n\n'));
    assert.ok(!text.includes('Branch') && !text.includes('First visit') && !text.includes('Bring passport'));
    assert.ok(text.includes('A-001') && text.includes('Thank you'));
    assert.ok(!systemReceipt({ ...doc, ticketDesign: 'ultra', footer: 'x'.repeat(50) }).includes('xxx'));
    const hidden = systemReceipt({ ...doc, ticketDesign: 'ultra', showService: false, showDateTime: false, showPosition: false });
    assert.ok(!hidden.includes('Consultation') && !hidden.includes(' | '));
  }
});

test('security: forged session cookie does not bypass rate limits; privileged ticket issue requires CSRF/Origin; live print driver reloads', async () => {
  const { buildApp } = await import('../server/app');
  const { loadConfig } = await import('../server/config');
  const { seed } = await import('../server/db/init');
  const { EventBus } = await import('../server/services/events');
  const { PrintService } = await import('../server/printing/print-service');
  const { createDriver } = await import('../server/printing/drivers/mock-driver');
  const { createSession, SESSION_COOKIE } = await import('../server/security/sessions');
  const { originAllowed } = await import('../server/routes/helpers');

  // X-Forwarded-Host is ignored unless trustProxy is explicitly enabled.
  assert.equal(originAllowed('https://evil.example', 'localhost:3000', 'evil.example', false), false);
  assert.equal(originAllowed('https://proxy.example', 'localhost:3000', 'proxy.example', true), true);

  // PRINT_DRIVER config sets initial seeded driver.
  const seedDb = makeDb();
  try {
    seed(seedDb, { ...loadConfig(), printDriver: 'system', bootstrapAdminPassword: 'SeedPassword123' });
    assert.equal(getSettings(seedDb).print.driver, 'system');
  } finally { seedDb.close(); }

  const db = makeDb();
  const { actionA, win1 } = seedCatalog(db);
  const op = seedOperator(db, win1);
  db.prepare("UPDATE users SET role='admin', must_change_password=0 WHERE id=?").run(op.actor.userId);
  const session = createSession(db, op.actor.userId, 60_000);
  const bus = new EventBus();
  const print = new PrintService(db, createDriver('mock'), bus);
  const app = await buildApp({ config: loadConfig(), db, bus, print, webRoot: process.cwd() + '/dist/web' });
  try {
    // 1. Forged cookie must NOT bypass /api/auth/login rate limit (5/min).
    const forged = { cookie: `${SESSION_COOKIE}=forged-nonexistent-session` };
    for (let i = 0; i < 6; i++) {
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: forged, remoteAddress: '198.51.100.1', payload: { login: 'missing', password: 'wrong' } });
      assert.equal(res.statusCode, i < 5 ? 401 : 429);
      if (i === 5) assert.equal(res.json().error.code, 'RATE_LIMIT');
    }

    // 2. Even a real session cookie must NOT bypass /api/auth/login rate limit.
    const adminCookie = { cookie: `${SESSION_COOKIE}=${session.token}` };
    for (let i = 0; i < 6; i++) {
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: adminCookie, remoteAddress: '198.51.100.2', payload: { login: 'missing', password: 'wrong' } });
      assert.equal(res.statusCode, i < 5 ? 401 : 429);
    }

    // 3. Forged cookie must NOT bypass /api/tickets rate limit (20/min).
    for (let i = 0; i < 20; i++) {
      const res = await app.inject({ method: 'POST', url: '/api/tickets', headers: { ...forged, 'idempotency-key': `forged-t-${i}` }, remoteAddress: '198.51.100.3', payload: { reasonId: actionA.id } });
      assert.equal(res.statusCode, 200);
    }
    const forgedLimited = await app.inject({ method: 'POST', url: '/api/tickets', headers: { ...forged, 'idempotency-key': 'forged-t-21' }, remoteAddress: '198.51.100.3', payload: { reasonId: actionA.id } });
    assert.equal(forgedLimited.statusCode, 429);
    assert.equal(forgedLimited.json().error.code, 'RATE_LIMIT');

    // 4. Privileged desk/priority ticket issuance requires valid CSRF and Origin.
    const noCsrf = await app.inject({ method: 'POST', url: '/api/tickets', headers: { ...adminCookie, 'idempotency-key': 'desk-no-csrf-1' }, payload: { reasonId: actionA.id, source: 'desk', priority: 10 } });
    assert.equal(noCsrf.statusCode, 403);
    assert.equal(noCsrf.json().error.code, 'CSRF');

    const badOrigin = await app.inject({ method: 'POST', url: '/api/tickets', headers: { ...adminCookie, 'x-csrf-token': session.csrfToken, origin: 'https://evil.example', 'idempotency-key': 'desk-bad-origin-1' }, payload: { reasonId: actionA.id, source: 'desk', priority: 10 } });
    assert.equal(badOrigin.statusCode, 403);
    assert.equal(badOrigin.json().error.code, 'ORIGIN');

    const validDesk = await app.inject({ method: 'POST', url: '/api/tickets', headers: { ...adminCookie, 'x-csrf-token': session.csrfToken, 'idempotency-key': 'desk-valid-1' }, payload: { reasonId: actionA.id, source: 'desk', priority: 10 } });
    assert.equal(validDesk.statusCode, 200);

    // 5. PATCH /api/admin/settings reloads active PrintService driver without restart.
    const adminHeaders = { ...adminCookie, 'x-csrf-token': session.csrfToken };
    const beforeHealth = (await app.inject({ method: 'GET', url: '/api/print/health', headers: adminHeaders })).json();
    assert.equal(beforeHealth.state, 'ready');
    const switched = await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers: adminHeaders, payload: { settings: { print: { driver: 'escpos' } } } });
    assert.equal(switched.statusCode, 200);
    const afterHealth = (await app.inject({ method: 'GET', url: '/api/print/health', headers: adminHeaders })).json();
    assert.equal(afterHealth.state, 'unavailable');
  } finally {
    await app.close();
    await print.stop();
    db.close();
  }
});
