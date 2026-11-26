// Домен очереди: выдача, вызов, переходы статусов, no-show, смена суток, позиции и ETA.
// Команды переходов используют синхронные BEGIN IMMEDIATE; события пишутся в той же транзакции.
import type { Db } from '../db/connection';
import { badRequest, conflict, notFound } from './catalog';
import { insertAudit, insertEvent } from './events';
import { getSettings, type SettingsBag } from './settings';
import { businessDateInTz, formatTicketNumber, nowMs, randomToken, sha256, uuid } from '../util/time';
import type { CallAnnouncedPayload, DisplaySnapshot, IssuedTicketDto, TicketDto, TicketStatus, WsEnvelope } from '../../shared/dto';

export interface Actor {
  userId: string;
  displayName: string;
  isAdmin: boolean;
  requestId?: string;
  sessionHash?: string;
}

interface TicketRow {
  id: string;
  business_date: string;
  service_id: string;
  reason_id: string | null;
  reason_title_snapshot: string | null;
  service_name_snapshot: string;
  prefix_snapshot: string;
  daily_number: number;
  display_number: string;
  priority: number;
  status: TicketStatus;
  window_id: string | null;
  source: 'kiosk' | 'desk';
  created_at: number;
  queue_entered_at: number;
  called_at: number | null;
  serving_at: number | null;
  finished_at: number | null;
  no_show_deadline: number | null;
  version: number;
  window_number: string | null;
  last_call_at: number | null;
}

function rowToDto(r: TicketRow, pos?: { position: number | null; etaSec: number | null }): TicketDto {
  return {
    id: r.id,
    businessDate: r.business_date,
    displayNumber: r.display_number,
    serviceId: r.service_id,
    serviceName: r.service_name_snapshot,
    reasonTitle: r.reason_title_snapshot,
    status: r.status,
    priority: r.priority,
    windowId: r.window_id,
    windowNumber: r.window_number,
    source: r.source,
    createdAt: r.created_at,
    queueEnteredAt: r.queue_entered_at,
    calledAt: r.called_at,
    lastCallAt: r.last_call_at,
    servingAt: r.serving_at,
    finishedAt: r.finished_at,
    noShowDeadline: r.no_show_deadline,
    position: pos?.position ?? null,
    etaSec: pos?.etaSec ?? null,
    version: r.version,
  };
}

const TICKET_SELECT = `
  SELECT t.*, w.number AS window_number, (SELECT MAX(c.created_at) FROM calls c WHERE c.ticket_id=t.id) AS last_call_at FROM tickets t
  LEFT JOIN windows w ON w.id = t.window_id
  JOIN services s ON s.id = t.service_id
`;

// ---------- Позиции и ETA ----------

interface AvgDurations {
  avg(serviceId: string): number;
}

function computeAvgDurations(db: Db, settings: SettingsBag): AvgDurations {
  const rows = db
    .prepare(
      `SELECT service_id, COUNT(*) AS c, AVG((finished_at - serving_at) / 1000.0) AS avg_wait
       FROM tickets WHERE status='done' AND serving_at IS NOT NULL AND finished_at >= ?
       GROUP BY service_id`,
    )
    .all(nowMs() - 7 * 24 * 3600 * 1000) as { service_id: string; c: number; avg_wait: number }[];
  const byId = new Map<string, number>();
  for (const r of rows) if (r.c >= 5 && r.avg_wait > 0) byId.set(r.service_id, r.avg_wait);
  const defaults = new Map<string, number>();
  for (const s of db.prepare('SELECT id, default_duration_sec FROM services').all() as { id: string; default_duration_sec: number }[]) {
    defaults.set(s.id, s.default_duration_sec);
  }
  return {
    avg(serviceId: string): number {
      return byId.get(serviceId) ?? defaults.get(serviceId) ?? 300;
    },
  };
}

export interface QueueView {
  positions: Map<string, { position: number; etaSec: number | null }>;
}

/** Позиция — место среди waiting той же услуги; ETA — симуляция по занятым окнам с lease. */
export function computeQueueView(db: Db, businessDate: string, settings: SettingsBag): QueueView {
  const waiting = db
    .prepare(
      `${TICKET_SELECT} WHERE t.business_date = ? AND t.status = 'waiting'
       ORDER BY (t.priority + s.base_priority + MIN(50, MAX(0, (? - t.queue_entered_at) / 60000.0 * 2))) DESC, t.queue_entered_at ASC, t.created_at ASC, t.rowid ASC`,
    )
    .all(businessDate, nowMs()) as TicketRow[];

  const positions = new Map<string, { position: number; etaSec: number | null }>();
  const counters = new Map<string, number>();
  for (const t of waiting) {
    const n = (counters.get(t.service_id) ?? 0) + 1;
    counters.set(t.service_id, n);
    positions.set(t.id, { position: n, etaSec: null });
  }

  const avg = computeAvgDurations(db, settings);
  const now = nowMs();

  // Окна с действующей lease и активным талоном: виртуальные часы освобождения.
  const leases = db
    .prepare('SELECT window_id, expires_at FROM operator_leases WHERE expires_at > ?')
    .all(now) as { window_id: string; expires_at: number }[];
  const leasedWindowIds = new Set(leases.map((l) => l.window_id));
  const enabledWindows = (db.prepare("SELECT id FROM windows WHERE enabled = 1").all() as { id: string }[]).map((w) => w.id);
  const windowServices = new Map<string, Set<string>>();
  for (const ws of db.prepare('SELECT window_id, service_id FROM window_services').all() as { window_id: string; service_id: string }[]) {
    const set = windowServices.get(ws.window_id) ?? new Set<string>();
    set.add(ws.service_id);
    windowServices.set(ws.window_id, set);
  }
  const availableAt = new Map<string, number>();
  for (const wid of enabledWindows) {
    if (!leasedWindowIds.has(wid)) continue;
    const active = db
      .prepare(`${TICKET_SELECT} WHERE t.window_id = ? AND t.status IN ('called','serving') LIMIT 1`)
      .get(wid) as TicketRow | undefined;
    let base = now;
    if (active) {
      if (active.status === 'serving' && active.serving_at) {
        base = now + Math.max(30, avg.avg(active.service_id) - (now - active.serving_at) / 1000) * 1000;
      } else if (active.no_show_deadline) {
        base = Math.max(now, active.no_show_deadline) + avg.avg(active.service_id) * 1000;
      }
    }
    availableAt.set(wid, base);
  }

  // Назначение: глобальный порядок FIFO+priority, каждому талону — самое раннее подходящее окно с lease.
  for (const t of waiting) {
    let best: { wid: string; at: number } | null = null;
    for (const [wid, at] of availableAt) {
      if (!windowServices.get(wid)?.has(t.service_id)) continue;
      if (!best || at < best.at) best = { wid, at };
    }
    if (best) {
      positions.get(t.id)!.etaSec = Math.max(0, Math.round((best.at - now) / 1000));
      availableAt.set(best.wid, best.at + avg.avg(t.service_id) * 1000);
    }
  }
  return { positions };
}

// ---------- Смена суток ----------

export function currentBusinessDate(db: Db): string {
  const settings = getSettings(db);
  return businessDateInTz(nowMs(), settings.organization.timezone);
}

/** Отменяет активные талоны прошлых дней. Возвращает события, если что-то изменилось. */
export function ensureBusinessDayTx(db: Db, businessDate: string): WsEnvelope[] {
  const stale = db
    .prepare("SELECT id, display_number FROM tickets WHERE business_date < ? AND status IN ('waiting','called','serving')")
    .all(businessDate) as { id: string; display_number: string }[];
  if (stale.length === 0) return [];
  const now = nowMs();
  const envelopes: WsEnvelope[] = [];
  const upd = db.prepare("UPDATE tickets SET status='cancelled', cancel_reason='day_rollover', window_id=NULL, finished_at=?, version=version+1 WHERE id=?");
  for (const t of stale) {
    upd.run(now, t.id);
    insertAudit(db, { actorUserId: null, actorKind: 'system', action: 'ticket.day_rollover', entityType: 'ticket', entityId: t.id });
  }
  envelopes.push(insertEvent(db, 'system.day-changed', { businessDate, cancelled: stale.length }));
  envelopes.push(insertEvent(db, 'queue.changed', { businessDate }));
  return envelopes;
}

// ---------- Выдача талона ----------

export interface IssueInput {
  source: 'kiosk' | 'desk';
  reasonId: string;
  priority?: number;
  actor?: Actor; // для desk
}

export interface IssueResult {
  issued: IssuedTicketDto;
  trackingToken: string;
  envelopes: WsEnvelope[];
}

/** Проверяет терминальный action и всю цепочку предков; бросает 4xx при недопустимом пути. */
function resolveIssuableAction(db: Db, reasonId: string): { reasonId: string; title: string; serviceId: string; serviceName: string; prefix: string } {
  const node = db.prepare('SELECT * FROM reasons WHERE id = ?').get(reasonId) as
    | { id: string; parent_id: string | null; node_type: string; service_id: string | null; title: string; enabled: number }
    | undefined;
  if (!node || node.node_type !== 'action') throw badRequest('Select a terminal service action');
  if (node.enabled !== 1 || !node.service_id) throw conflict('Reason is disabled', 'DISABLED');
  let cursor: string | null = node.parent_id;
  while (cursor) {
    const parent = db.prepare('SELECT parent_id, enabled FROM reasons WHERE id = ?').get(cursor) as { parent_id: string | null; enabled: number } | undefined;
    if (!parent || parent.enabled !== 1) throw conflict('Reason category branch is disabled', 'DISABLED');
    cursor = parent.parent_id;
  }
  const service = db.prepare('SELECT id, name, prefix, enabled FROM services WHERE id = ?').get(node.service_id) as
    | { id: string; name: string; prefix: string; enabled: number }
    | undefined;
  if (!service || service.enabled !== 1) throw conflict('Service is disabled', 'DISABLED');
  return { reasonId: node.id, title: node.title, serviceId: service.id, serviceName: service.name, prefix: service.prefix };
}

export function issueTicket(db: Db, input: IssueInput): IssueResult {
  const settings = getSettings(db);
  const trackingToken = randomToken(16);
  const result = db.transaction((): { issued: IssuedTicketDto; envelopes: WsEnvelope[] } => {
    const envelopes: WsEnvelope[] = [];
    const businessDate = currentBusinessDate(db);
    envelopes.push(...ensureBusinessDayTx(db, businessDate));
    const action = resolveIssuableAction(db, input.reasonId);
    const priority = input.priority === 10 ? 10 : 0; // право повышенного приоритета проверяет маршрут
    const now = nowMs();
    db.prepare(
      `INSERT INTO daily_counters (business_date, service_id, last_number) VALUES (?, ?, 1)
       ON CONFLICT(business_date, service_id) DO UPDATE SET last_number = last_number + 1`,
    ).run(businessDate, action.serviceId);
    const dailyNumber = (
      db.prepare('SELECT last_number FROM daily_counters WHERE business_date = ? AND service_id = ?').get(businessDate, action.serviceId) as {
        last_number: number;
      }
    ).last_number;
    const displayNumber = formatTicketNumber(action.prefix, dailyNumber);
    const id = uuid();
    db.prepare(
      `INSERT INTO tickets (id, business_date, service_id, reason_id, reason_title_snapshot, service_name_snapshot, prefix_snapshot,
         daily_number, display_number, priority, status, source, created_by, created_at, queue_entered_at, version, tracking_token_hash)
       VALUES (?,?,?,?,?,?,?,?,?,?, 'waiting', ?,?,?,?, 1, ?)`,
    ).run(
      id,
      businessDate,
      action.serviceId,
      action.reasonId,
      action.title,
      action.serviceName,
      action.prefix,
      dailyNumber,
      displayNumber,
      priority,
      input.source,
      input.actor?.userId ?? null,
      now,
      now,
      sha256(trackingToken),
    );
    insertAudit(db, {
      actorUserId: input.actor?.userId ?? null,
      actorKind: input.actor ? 'user' : 'kiosk',
      action: 'ticket.issue',
      entityType: 'ticket',
      entityId: id,
      after: { displayNumber, reason: action.title, source: input.source },
      requestId: input.actor?.requestId,
    });
    envelopes.push(insertEvent(db, 'queue.changed', { businessDate, serviceId: action.serviceId }));
    envelopes.push(insertEvent(db, 'ticket.updated', { ticketId: id, displayNumber, status: 'waiting', position: null, etaSec: null }));
    const view = computeQueueView(db, businessDate, settings);
    const pos = view.positions.get(id);
    const issued: IssuedTicketDto = {
      ticketId: id,
      displayNumber,
      businessDate,
      status: 'waiting',
      serviceName: action.serviceName,
      position: pos?.position ?? null,
      etaSec: pos?.etaSec ?? null,
      trackingToken,
    };
    return { issued, envelopes };
  })();
  return { ...result, trackingToken };
}

// ---------- Lease окна ----------

export function assertWindowLease(db: Db, windowId: string, actor: Actor): void {
  const win = db.prepare('SELECT id, enabled FROM windows WHERE id = ?').get(windowId) as { id: string; enabled: number } | undefined;
  if (!win) throw notFound('Window not found');
  if (win.enabled !== 1) throw conflict('Window is disabled', 'WINDOW_DISABLED');
  if (actor.isAdmin) return;
  const lease = db.prepare('SELECT user_id, session_hash, expires_at FROM operator_leases WHERE window_id = ?').get(windowId) as
    | { user_id: string; session_hash: string; expires_at: number }
    | undefined;
  if (!lease || lease.expires_at <= nowMs()) throw conflict('Workstation is not claimed; claim the window first', 'NO_LEASE');
  if (lease.user_id !== actor.userId || (actor.sessionHash !== undefined && lease.session_hash !== actor.sessionHash)) throw conflict(`Window is occupied by another operator (${lease.user_id})`, 'WINDOW_TAKEN');
}

// ---------- Calls & Transitions ----------

interface MutationResult {
  ticket: TicketDto | null;
  call?: CallAnnouncedPayload;
  envelopes: WsEnvelope[];
}

function loadTicket(id: string): (db: Db) => TicketRow {
  return (db) => {
    const row = db.prepare(`${TICKET_SELECT} WHERE t.id = ?`).get(id) as TicketRow | undefined;
    if (!row) throw notFound('Ticket not found');
    return row;
  };
}

function withTicketMutation<T>(db: Db, fn: (ctx: { envelopes: WsEnvelope[]; businessDate: string; settings: SettingsBag }) => T): { value: T; envelopes: WsEnvelope[] } {
  return db.transaction(() => {
    const settings = getSettings(db);
    const envelopes: WsEnvelope[] = [];
    const businessDate = currentBusinessDate(db);
    envelopes.push(...ensureBusinessDayTx(db, businessDate));
    const value = fn({ envelopes, businessDate, settings });
    return { value, envelopes };
  }).immediate();
}

/** «Вызвать следующего»: атомарный выбор priority + basePriority + aging среди услуг окна. */
export function callNext(db: Db, windowId: string, actor: Actor): MutationResult {
  const { value, envelopes } = withTicketMutation(db, (ctx) => {
    assertWindowLease(db, windowId, actor);
    const active = db
      .prepare("SELECT id FROM tickets WHERE window_id = ? AND status IN ('called','serving')")
      .get(windowId);
    if (active) throw conflict('Window already has an active ticket', 'WINDOW_BUSY');
    const candidate = db
      .prepare(
        `SELECT t.id FROM tickets t
         JOIN services s ON s.id = t.service_id
         JOIN window_services ws ON ws.window_id = ? AND ws.service_id = t.service_id
         WHERE t.business_date = ? AND t.status = 'waiting'
         ORDER BY (t.priority + s.base_priority + MIN(50, MAX(0, (? - t.queue_entered_at) / 60000.0 * 2))) DESC, t.queue_entered_at ASC, t.created_at ASC, t.rowid ASC
         LIMIT 1`,
      )
      .get(windowId, ctx.businessDate, nowMs()) as { id: string } | undefined;
    if (!candidate) return null;
    return doCallTx(db, ctx, candidate.id, windowId, actor, 'initial');
  });
  return { ticket: value?.ticket ?? null, call: value?.call, envelopes };
}

export function callTicket(db: Db, windowId: string, ticketId: string, bypassReason: string, actor: Actor): MutationResult {
  const { value, envelopes } = withTicketMutation(db, (ctx) => {
    assertWindowLease(db, windowId, actor);
    const active = db.prepare("SELECT id FROM tickets WHERE window_id = ? AND status IN ('called','serving')").get(windowId);
    if (active) throw conflict('Window already has an active ticket', 'WINDOW_BUSY');
    const t = loadTicket(ticketId)(db);
    if (t.status !== 'waiting' || t.business_date !== ctx.businessDate) throw conflict('Ticket is not in today\'s waiting queue', 'BAD_STATE');
    const inWindow = db.prepare('SELECT 1 AS x FROM window_services WHERE window_id = ? AND service_id = ?').get(windowId, t.service_id);
    if (!inWindow) throw conflict('Ticket service is not routed to this window', 'SERVICE_MISMATCH');
    insertAudit(db, {
      actorUserId: actor.userId,
      actorKind: 'user',
      action: 'ticket.call_bypass_fifo',
      entityType: 'ticket',
      entityId: ticketId,
      after: { reason: bypassReason || '(not specified)' },
      requestId: actor.requestId,
    });
    return doCallTx(db, ctx, ticketId, windowId, actor, 'initial');
  });
  return { ticket: value?.ticket ?? null, call: value?.call, envelopes };
}

function doCallTx(
  db: Db,
  ctx: { envelopes: WsEnvelope[]; businessDate: string; settings: SettingsBag },
  ticketId: string,
  windowId: string,
  actor: Actor,
  kind: 'initial' | 'repeat',
): { ticket: TicketDto; call: CallAnnouncedPayload } {
  const t = loadTicket(ticketId)(db);
  const now = nowMs();
  const deadline = now + ctx.settings.queue.noShowSec * 1000;
  const win = db.prepare('SELECT number FROM windows WHERE id = ?').get(windowId) as { number: string };
  const callNumber = (db.prepare('SELECT COUNT(*) AS c FROM calls WHERE ticket_id = ?').get(ticketId) as { c: number }).c + 1;
  const callId = uuid();
  db.prepare(
    `INSERT INTO calls (id, ticket_id, window_id, operator_id, call_number, kind, announced_number, window_number_snapshot, created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(callId, ticketId, windowId, actor.userId, callNumber, kind, t.display_number, win.number, now);
  const info = db
    .prepare(
      `UPDATE tickets SET status='called', window_id=?, called_at=?, no_show_deadline=?, version=version+1
       WHERE id=? AND status='waiting'`,
    )
    .run(windowId, now, deadline, ticketId);
  if (info.changes !== 1) throw conflict('Ticket was already called by a concurrent request', 'RACE');
  insertAudit(db, { actorUserId: actor.userId, actorKind: 'user', action: `ticket.call_${kind}`, entityType: 'ticket', entityId: ticketId, requestId: actor.requestId });
  const call: CallAnnouncedPayload = {
    callId,
    ticketNumber: t.display_number,
    windowId,
    windowNumber: win.number,
    repeat: kind === 'repeat',
    deadline,
  };
  ctx.envelopes.push(insertEvent(db, 'call.announced', { ...call } as unknown as Record<string, unknown>));
  ctx.envelopes.push(insertEvent(db, 'ticket.updated', { ticketId, displayNumber: t.display_number, status: 'called', position: null, etaSec: null }));
  ctx.envelopes.push(insertEvent(db, 'queue.changed', { businessDate: ctx.businessDate, serviceId: t.service_id }));
  ctx.envelopes.push(insertEvent(db, 'window.updated', { windowId }));
  const row = loadTicket(ticketId)(db);
  return { ticket: rowToDto(row), call };
}

export function recall(db: Db, ticketId: string, actor: Actor): MutationResult {
  const { value, envelopes } = withTicketMutation(db, (ctx) => {
    const t = loadTicket(ticketId)(db);
    if (t.status !== 'called' || !t.window_id) throw conflict('Recall is only available for called tickets', 'BAD_STATE');
    assertWindowLease(db, t.window_id, actor);
    const now = nowMs();
    const repeats = (db.prepare("SELECT COUNT(*) AS c FROM calls WHERE ticket_id = ? AND kind='repeat'").get(ticketId) as { c: number }).c;
    if (repeats >= ctx.settings.queue.recallLimit) throw conflict('Recall limit reached', 'RECALL_LIMIT');
    const lastCall = db.prepare('SELECT created_at FROM calls WHERE ticket_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(ticketId) as
      | { created_at: number }
      | undefined;
    if (lastCall && now - lastCall.created_at < ctx.settings.queue.recallCooldownSec * 1000) {
      throw conflict('Recall is currently on cooldown', 'RECALL_COOLDOWN');
    }
    const deadline = now + ctx.settings.queue.noShowSec * 1000;
    const win = db.prepare('SELECT number FROM windows WHERE id = ?').get(t.window_id) as { number: string };
    const callNumber = (db.prepare('SELECT COUNT(*) AS c FROM calls WHERE ticket_id = ?').get(ticketId) as { c: number }).c + 1;
    const callId = uuid();
    db.prepare(
      `INSERT INTO calls (id, ticket_id, window_id, operator_id, call_number, kind, announced_number, window_number_snapshot, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).run(callId, ticketId, t.window_id, actor.userId, callNumber, 'repeat', t.display_number, win.number, now);
    db.prepare('UPDATE tickets SET no_show_deadline=?, version=version+1 WHERE id=?').run(deadline, ticketId);
    insertAudit(db, { actorUserId: actor.userId, actorKind: 'user', action: 'ticket.recall', entityType: 'ticket', entityId: ticketId, requestId: actor.requestId });
    const call: CallAnnouncedPayload = { callId, ticketNumber: t.display_number, windowId: t.window_id, windowNumber: win.number, repeat: true, deadline };
    ctx.envelopes.push(insertEvent(db, 'call.announced', { ...call } as unknown as Record<string, unknown>));
    ctx.envelopes.push(insertEvent(db, 'ticket.updated', { ticketId, displayNumber: t.display_number, status: 'called', position: null, etaSec: null }));
    return { ticket: rowToDto(loadTicket(ticketId)(db)), call };
  });
  return { ticket: value?.ticket ?? null, call: value?.call, envelopes };
}

interface SetClause {
  sql: string;
  params: unknown[];
}

function simpleTransition(
  db: Db,
  ticketId: string,
  actor: Actor,
  from: TicketStatus[],
  to: TicketStatus,
  action: string,
  buildSet: (t: TicketRow, now: number) => SetClause,
): MutationResult {
  const { value, envelopes } = withTicketMutation(db, (ctx) => {
    const t = loadTicket(ticketId)(db);
    if (!from.includes(t.status)) throw conflict(`Invalid state transition: ${t.status} -> ${to}`, 'BAD_STATE');
    if (to === 'serving' || to === 'done' || to === 'no_show') {
      if (!t.window_id) throw conflict('Ticket has no assigned window', 'NO_WINDOW');
      assertWindowLease(db, t.window_id, actor);
    }
    const now = nowMs();
    const set = buildSet(t, now);
    const inFrm = from.map(() => '?').join(',');
    const info = db
      .prepare(`UPDATE tickets SET status='${to}', ${set.sql}, version=version+1 WHERE id=? AND status IN (${inFrm})`)
      .run(...set.params, ticketId, ...from);
    if (info.changes !== 1) throw conflict('Ticket state changed concurrently', 'RACE');
    insertAudit(db, { actorUserId: actor.userId, actorKind: 'user', action, entityType: 'ticket', entityId: ticketId, before: { status: t.status }, after: { status: to }, requestId: actor.requestId });
    ctx.envelopes.push(insertEvent(db, 'ticket.updated', { ticketId, displayNumber: t.display_number, status: to, position: null, etaSec: null }));
    ctx.envelopes.push(insertEvent(db, 'queue.changed', { businessDate: ctx.businessDate, serviceId: t.service_id }));
    if (t.window_id) ctx.envelopes.push(insertEvent(db, 'window.updated', { windowId: t.window_id }));
    return rowToDto(loadTicket(ticketId)(db));
  });
  return { ticket: value ?? null, envelopes };
}

export function startServing(db: Db, ticketId: string, actor: Actor): MutationResult {
  return simpleTransition(db, ticketId, actor, ['called'], 'serving', 'ticket.start', (_t, now) => ({
    sql: 'serving_at=?, no_show_deadline=NULL',
    params: [now],
  }));
}

export function completeAndCallNext(db: Db, windowId: string, currentTicketId: string, actor: Actor): MutationResult {
  const { value, envelopes } = withTicketMutation(db, (ctx) => {
    assertWindowLease(db, windowId, actor);
    // 1. Завершаем текущий талон
    const t = loadTicket(currentTicketId)(db);
    if (t.status !== 'serving') throw conflict(`Only a serving ticket can be completed (current: ${t.status})`, 'BAD_STATE');
    if (t.window_id !== windowId) throw conflict('Ticket is being served at another window', 'BAD_STATE');
    const now = nowMs();
    const info = db
      .prepare(`UPDATE tickets SET status='done', finished_at=?, window_id=NULL, version=version+1 WHERE id=? AND status='serving' AND window_id=? AND version=?`)
      .run(now, currentTicketId, windowId, t.version);
    if (info.changes !== 1) throw conflict('Ticket state changed concurrently', 'RACE');
    insertAudit(db, {
      actorUserId: actor.userId,
      actorKind: 'user',
      action: 'ticket.complete',
      entityType: 'ticket',
      entityId: currentTicketId,
      before: { status: t.status },
      after: { status: 'done' },
      requestId: actor.requestId,
    });
    ctx.envelopes.push(insertEvent(db, 'ticket.updated', { ticketId: currentTicketId, displayNumber: t.display_number, status: 'done', position: null, etaSec: null }));
    ctx.envelopes.push(insertEvent(db, 'queue.changed', { businessDate: ctx.businessDate, serviceId: t.service_id }));

    // 2. Ищем следующий талон для окна
    const candidate = db
      .prepare(
        `SELECT t.id FROM tickets t
         JOIN services s ON s.id = t.service_id
         JOIN window_services ws ON ws.window_id = ? AND ws.service_id = t.service_id
         WHERE t.business_date = ? AND t.status = 'waiting'
         ORDER BY (t.priority + s.base_priority + MIN(50, MAX(0, (? - t.queue_entered_at) / 60000.0 * 2))) DESC, t.queue_entered_at ASC, t.created_at ASC, t.rowid ASC
         LIMIT 1`,
      )
      .get(windowId, ctx.businessDate, nowMs()) as { id: string } | undefined;

    if (!candidate) {
      ctx.envelopes.push(insertEvent(db, 'window.updated', { windowId }));
      return null;
    }

    return doCallTx(db, ctx, candidate.id, windowId, actor, 'initial');
  });

  return { ticket: value?.ticket ?? null, call: value?.call, envelopes };
}

export function completeTicket(db: Db, ticketId: string, actor: Actor): MutationResult {
  return simpleTransition(db, ticketId, actor, ['serving'], 'done', 'ticket.complete', (_t, now) => ({
    sql: 'finished_at=?, window_id=NULL',
    params: [now],
  }));
}

export function markNoShow(db: Db, ticketId: string, actor: Actor): MutationResult {
  return simpleTransition(db, ticketId, actor, ['called'], 'no_show', 'ticket.no_show', (_t, now) => ({
    sql: 'finished_at=?, window_id=NULL',
    params: [now],
  }));
}

export function requeue(db: Db, ticketId: string, actor: Actor): MutationResult {
  return simpleTransition(db, ticketId, actor, ['no_show'], 'waiting', 'ticket.requeue', (_t, now) => ({
    sql: 'queue_entered_at=?, window_id=NULL, called_at=NULL, no_show_deadline=NULL',
    params: [now],
  }));
}

export function cancelTicket(db: Db, ticketId: string, reason: string, actor: Actor): MutationResult {
  if (!reason?.trim()) throw badRequest('Cancellation reason is required');
  return simpleTransition(db, ticketId, actor, ['waiting'], 'cancelled', 'ticket.cancel', (_t, now) => ({
    sql: 'finished_at=?, cancel_reason=?, window_id=NULL',
    params: [now, reason.trim()],
  }));
}

export function setPriority(db: Db, ticketId: string, priority: number, actor: Actor): MutationResult {
  const p = priority === 10 ? 10 : 0;
  const { value, envelopes } = withTicketMutation(db, (ctx) => {
    const t = loadTicket(ticketId)(db);
    if (t.status !== 'waiting') throw conflict('Priority can only be changed for waiting tickets', 'BAD_STATE');
    db.prepare('UPDATE tickets SET priority=?, version=version+1 WHERE id=?').run(p, ticketId);
    insertAudit(db, { actorUserId: actor.userId, actorKind: 'user', action: 'ticket.priority', entityType: 'ticket', entityId: ticketId, before: { priority: t.priority }, after: { priority: p }, requestId: actor.requestId });
    ctx.envelopes.push(insertEvent(db, 'queue.changed', { businessDate: ctx.businessDate, serviceId: t.service_id }));
    return rowToDto(loadTicket(ticketId)(db));
  });
  return { ticket: value ?? null, envelopes };
}

// ---------- no-show таймер ----------

export function expireNoShows(db: Db): WsEnvelope[] {
  const settings = getSettings(db);
  return db.transaction((): WsEnvelope[] => {
    const now = nowMs();
    const businessDate = currentBusinessDate(db);
    const envelopes: WsEnvelope[] = ensureBusinessDayTx(db, businessDate);
    const due = db
      .prepare("SELECT id, display_number, service_id, window_id FROM tickets WHERE status='called' AND no_show_deadline IS NOT NULL AND no_show_deadline < ?")
      .all(now) as { id: string; display_number: string; service_id: string; window_id: string | null }[];
    for (const t of due) {
      db.prepare("UPDATE tickets SET status='no_show', window_id=NULL, finished_at=?, version=version+1 WHERE id=? AND status='called'").run(now, t.id);
      insertAudit(db, { actorUserId: null, actorKind: 'system', action: 'ticket.no_show_timeout', entityType: 'ticket', entityId: t.id });
      envelopes.push(insertEvent(db, 'ticket.updated', { ticketId: t.id, displayNumber: t.display_number, status: 'no_show', position: null, etaSec: null }));
      envelopes.push(insertEvent(db, 'queue.changed', { businessDate, serviceId: t.service_id }));
      if (t.window_id) envelopes.push(insertEvent(db, 'window.updated', { windowId: t.window_id }));
    }
    return envelopes;
  })();
}

// ---------- Списки ----------

export function listQueue(db: Db, filters: { serviceId?: string; status?: string; businessDate?: string }): TicketDto[] {
  const businessDate = filters.businessDate ?? currentBusinessDate(db);
  const settings = getSettings(db);
  const where = ['t.business_date = ?'];
  const params: unknown[] = [businessDate];
  if (filters.serviceId) {
    where.push('t.service_id = ?');
    params.push(filters.serviceId);
  }
  if (filters.status) {
    where.push('t.status = ?');
    params.push(filters.status);
  }
  const rows = db
    .prepare(`${TICKET_SELECT} WHERE ${where.join(' AND ')} ORDER BY t.created_at DESC LIMIT 500`)
    .all(...params) as TicketRow[];
  const view = computeQueueView(db, businessDate, settings);
  return rows.map((r) => rowToDto(r, view.positions.get(r.id)));
}

export function ticketStatusForTracking(db: Db, ticketId: string, trackingToken: string): TicketDto | null {
  const row = db.prepare(`${TICKET_SELECT} WHERE t.id = ? AND t.tracking_token_hash = ?`).get(ticketId, sha256(trackingToken)) as TicketRow | undefined;
  if (!row) return null;
  const settings = getSettings(db);
  const view = computeQueueView(db, row.business_date, settings);
  return rowToDto(row, view.positions.get(row.id));
}

// ---------- Снапшоты панелей ----------

export function workingTickets(db: Db, businessDate: string): TicketDto[] {
  const settings = getSettings(db);
  const rows = db
    .prepare(
      `${TICKET_SELECT} WHERE t.business_date = ? AND t.status IN ('waiting','called','serving')
       ORDER BY (t.priority + s.base_priority + MIN(50, MAX(0, (? - t.queue_entered_at) / 60000.0 * 2))) DESC, t.queue_entered_at ASC, t.created_at ASC, t.rowid ASC`,
    )
    .all(businessDate, nowMs()) as TicketRow[];
  const view = computeQueueView(db, businessDate, settings);
  return rows.map((r) => rowToDto(r, view.positions.get(r.id)));
}

export function displaySnapshot(db: Db): DisplaySnapshot {
  const settings = getSettings(db);
  const businessDate = currentBusinessDate(db);
  const windowIds = settings.display.windowIds.slice(0, 2);
  const slots = windowIds.map((wid) => {
    const win = db.prepare('SELECT id, number, name, enabled FROM windows WHERE id = ?').get(wid) as
      | { id: string; number: string; name: string | null; enabled: number }
      | undefined;
    if (!win || win.enabled !== 1) {
      return { windowId: wid, windowNumber: '?', windowName: null, current: null };
    }
    const active = db
      .prepare("SELECT display_number, service_name_snapshot, status, called_at FROM tickets WHERE window_id = ? AND status IN ('called','serving') LIMIT 1")
      .get(wid) as { display_number: string; service_name_snapshot: string; status: 'called' | 'serving'; called_at: number } | undefined;
    return {
      windowId: wid,
      windowNumber: win.number,
      windowName: win.name,
      current: active ? { displayNumber: active.display_number, serviceName: active.service_name_snapshot, status: active.status, calledAt: active.called_at ?? 0 } : null,
    };
  });
  const slotServiceIds = new Set<string>();
  for (const wid of windowIds) {
    for (const ws of db.prepare('SELECT service_id FROM window_services WHERE window_id = ?').all(wid) as { service_id: string }[]) {
      slotServiceIds.add(ws.service_id);
    }
  }
  const waitingAll = workingTickets(db, businessDate).filter((t) => t.status === 'waiting' && slotServiceIds.has(t.serviceId));
  return {
    revision: 0,
    businessDate,
    organization: settings.organization.name,
    slots,
    waiting: waitingAll.slice(0, settings.display.waitingLimit).map((t, idx) => ({
      displayNumber: t.displayNumber,
      serviceName: t.serviceName,
      queueOrder: idx + 1,
      etaSec: t.etaSec,
    })),
    audio: settings.audio,
    configured: windowIds.length === 2,
    style: settings.display.style,
    styleSwitcher: settings.display.styleSwitcher,
  };
}