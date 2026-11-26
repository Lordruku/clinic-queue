// Маршруты персонала: очередь, окна, lease, команды вызова и переходов.
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  assertWindowLease,
  callNext,
  callTicket,
  cancelTicket,
  completeAndCallNext,
  completeTicket,
  currentBusinessDate,
  listQueue,
  markNoShow,
  recall,
  requeue,
  setPriority,
  startServing,
  workingTickets,
} from '../services/queue';
import { claimWindow, getLease, heartbeatWindow, releaseWindow } from '../services/lease';
import { actorFrom, requireIdempotencyKey, requestHash, requireUser, runIdempotent, type AuthedUser, type ServerCtx } from './helpers';
import { sendQueueError } from './public';
import { insertEvent } from '../services/events';
import { buildStaffSnapshot } from '../realtime/snapshots';
import { operatorStats } from '../services/operator-stats';
import type { Capability } from '../../shared/dto';

function requireStaff(req: Parameters<typeof requireUser>[0], reply: FastifyReply, mutation = true, capability?: Capability): AuthedUser | null {
  return requireUser(req, reply, { mutation, capability });
}

export function registerQueueRoutes(app: FastifyInstance, ctx: ServerCtx): void {
  app.get('/api/operator/stats', async (req, reply) => {
    const user = requireUser(req, reply, { mutation: false, capability: 'operator.call' });
    if (!user) return;
    return operatorStats(ctx.db, user.id);
  });
  app.get('/api/queue', async (req, reply) => {
    const user = requireStaff(req, reply, false);
    if (!user) return;
    const q = req.query as { serviceId?: string; status?: string; businessDate?: string };
    return { items: listQueue(ctx.db, q), businessDate: currentBusinessDate(ctx.db) };
  });

  app.get('/api/windows', async (req, reply) => {
    const user = requireStaff(req, reply, false);
    if (!user) return;
    const businessDate = currentBusinessDate(ctx.db);
    const windows = ctx.db.prepare('SELECT * FROM windows ORDER BY CAST(number AS INTEGER), number').all() as {
      id: string;
      number: string;
      name: string | null;
      enabled: number;
      version: number;
    }[];
    const active = new Map(
      workingTickets(ctx.db, businessDate)
        .filter((t) => t.windowId && (t.status === 'called' || t.status === 'serving'))
        .map((t) => [t.windowId as string, t]),
    );
    return {
      items: windows.map((w) => ({
        window: { id: w.id, number: w.number, name: w.name, enabled: w.enabled === 1, serviceIds: serviceIds(ctx, w.id), version: w.version },
        activeTicket: active.get(w.id) ?? null,
        leaseOwner: describeLease(ctx, w.id, user),
      })),
      businessDate,
    };
  });

  app.post('/api/windows/:id/claim', async (req, reply) => {
    const user = requireStaff(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    try {
      const holder = claimWindow(ctx.db, id, user.id, user.role === 'admin', user.sessionHash, reply.requestId);
      publishWindow(ctx, id);
      return { ok: true, lease: { windowId: id, expiresAt: holder.expiresAt } };
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  app.post('/api/windows/:id/heartbeat', async (req, reply) => {
    const user = requireStaff(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    try {
      const holder = heartbeatWindow(ctx.db, id, user.id, user.sessionHash);
      return { ok: true, lease: { windowId: id, expiresAt: holder.expiresAt } };
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  app.post('/api/windows/:id/release', async (req, reply) => {
    const user = requireStaff(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    try {
      releaseWindow(ctx.db, id, user.id, user.role === 'admin');
      publishWindow(ctx, id);
      return { ok: true };
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  app.post('/api/windows/:id/complete-and-call-next', async (req, reply) => {
    const user = requireStaff(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { ticketId?: string };
    if (typeof body.ticketId !== 'string' || !body.ticketId.trim()) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'ticketId must be a non-empty string' } });
    const key = requireIdempotencyKey(req, reply);
    if (!key) return;
    try {
      assertWindowLease(ctx.db, id, actorFrom(user, reply.requestId));
      const out = runIdempotent(ctx.db, `complete-and-call-next:${user.id}`, key, requestHash({ windowId: id, ticketId: body.ticketId }), 24 * 3600 * 1000, () =>
        completeAndCallNext(ctx.db, id, body.ticketId!, actorFrom(user, reply.requestId)),
      );
      if (!out.replay) ctx.bus.publishAll(out.result.envelopes);
      return { ticket: out.result.ticket, call: out.result.call ?? null, replay: out.replay };
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  // Команды с идемпотентным ключом: вызов следующего, вызов талона.
  app.post('/api/windows/:id/call-next', async (req, reply) => {
    const user = requireStaff(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const key = requireIdempotencyKey(req, reply);
    if (!key) return;
    try {
      const out = runIdempotent(ctx.db, 'call-next', key, requestHash({ windowId: id }), 24 * 3600 * 1000, () =>
        callNext(ctx.db, id, actorFrom(user, reply.requestId)),
      );
      if (!out.replay) ctx.bus.publishAll(out.result.envelopes);
      return { ticket: out.result.ticket, call: out.result.call ?? null, replay: out.replay };
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  app.post('/api/windows/:id/call-ticket', async (req, reply) => {
    const user = requireStaff(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { ticketId?: string; reason?: string };
    if (!body.ticketId) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'ticketId is required' } });
    const key = requireIdempotencyKey(req, reply);
    if (!key) return;
    try {
      const out = runIdempotent(ctx.db, 'call-ticket', key, requestHash(body), 24 * 3600 * 1000, () =>
        callTicket(ctx.db, id, body.ticketId!, body.reason || '', actorFrom(user, reply.requestId)),
      );
      if (!out.replay) ctx.bus.publishAll(out.result.envelopes);
      return { ticket: out.result.ticket, call: out.result.call ?? null, replay: out.replay };
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  const simpleCommand = (path: string, fn: (ticketId: string, actor: ReturnType<typeof actorFrom>) => { ticket: unknown; envelopes: import('../../shared/dto').WsEnvelope[] }) => {
    app.post(path, async (req, reply) => {
      const user = requireStaff(req, reply);
      if (!user) return;
      const { id } = req.params as { id: string };
      try {
        const result = fn(id, actorFrom(user, reply.requestId));
        ctx.bus.publishAll(result.envelopes);
        return { ticket: result.ticket };
      } catch (err) {
        return sendQueueError(reply, err);
      }
    });
  };

  simpleCommand('/api/tickets/:id/recall', (id, actor) => recall(ctx.db, id, actor));
  simpleCommand('/api/tickets/:id/start', (id, actor) => startServing(ctx.db, id, actor));
  simpleCommand('/api/tickets/:id/complete', (id, actor) => completeTicket(ctx.db, id, actor));
  simpleCommand('/api/tickets/:id/no-show', (id, actor) => markNoShow(ctx.db, id, actor));
  simpleCommand('/api/tickets/:id/requeue', (id, actor) => requeue(ctx.db, id, actor));

  app.post('/api/tickets/:id/cancel', async (req, reply) => {
    const user = requireStaff(req, reply, true, 'desk.issue');
    if (!user) return;
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { reason?: string };
    try {
      const result = cancelTicket(ctx.db, id, body.reason || '', actorFrom(user, reply.requestId));
      ctx.bus.publishAll(result.envelopes);
      return { ticket: result.ticket };
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  app.post('/api/tickets/:id/priority', async (req, reply) => {
    const user = requireStaff(req, reply, true, 'desk.priority');
    if (!user) return;
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { priority?: number };
    try {
      const result = setPriority(ctx.db, id, Number(body.priority) || 0, actorFrom(user, reply.requestId));
      ctx.bus.publishAll(result.envelopes);
      return { ticket: result.ticket };
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  // Сводка рабочего места оператора: снапшот для перво загрузки без WS.
  app.get('/api/staff/snapshot', async (req, reply) => {
    const user = requireStaff(req, reply, false);
    if (!user) return;
    return buildStaffSnapshot(ctx, user);
  });
}

function publishWindow(ctx: ServerCtx, windowId: string): void {
  const envelopes = ctx.db.transaction(() => [insertEvent(ctx.db, 'window.updated', { windowId })])();
  ctx.bus.publishAll(envelopes);
}

function describeLease(ctx: ServerCtx, windowId: string, viewer: { id: string; sessionHash: string }) {
  const lease = getLease(ctx.db, windowId);
  if (!lease) return null;
  return {
    userId: lease.userId,
    displayName: lease.displayName,
    sessionIdHint: lease.userId.slice(0, 8),
    expiresAt: lease.expiresAt,
    isMine: lease.userId === viewer.id,
    isMySession: lease.sessionHash === viewer.sessionHash,
  };
}

function serviceIds(ctx: ServerCtx, windowId: string): string[] {
  return (ctx.db.prepare('SELECT service_id FROM window_services WHERE window_id = ?').all(windowId) as { service_id: string }[]).map((r) => r.service_id);
}