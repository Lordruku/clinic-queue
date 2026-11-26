// Публичные маршруты: конфиг, дерево причин, табло, статус талона по tracking token, выдача.
import type { FastifyInstance } from 'fastify';
import { effectiveTree } from '../services/catalog';
import { getSettings, publicSettings } from '../services/settings';
import { displaySnapshot, issueTicket, ticketStatusForTracking } from '../services/queue';
import { loadUser, originAllowed, requireIdempotencyKey, requestHash, runIdempotent, type ServerCtx } from './helpers';
import { SESSION_COOKIE } from '../security/sessions';

export function registerPublicRoutes(app: FastifyInstance, ctx: ServerCtx): void {
  app.get('/api/public/config', async () => {
    const settings = getSettings(ctx.db);
    return { settings: publicSettings(settings) };
  });

  app.get('/api/public/reasons', async () => {
    return { items: effectiveTree(ctx.db), catalogVersion: catalogVersion(ctx) };
  });

  app.get('/api/public/display', async () => {
    return displaySnapshot(ctx.db);
  });

  // Own ticket status: Authorization: Bearer <trackingToken>.
  app.get('/api/tickets/:id/status', async (req, reply) => {
    const { id } = req.params as { id: string };
    const auth = req.headers.authorization;
    const token = auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
    if (!token) return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Tracking token required' } });
    const ticket = ticketStatusForTracking(ctx.db, id, token);
    if (!ticket) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
    return ticket;
  });

  app.post('/api/tickets/:id/reprint', {
    config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const auth = req.headers.authorization;
    const token = auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
    if (!token) return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Tracking token required' } });
    if (!ticketStatusForTracking(ctx.db, id, token)) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Ticket not found' } });
    const key = requireIdempotencyKey(req, reply);
    if (!key) return;
    try {
      const out = runIdempotent(ctx.db, `kiosk-reprint:${id}`, key, requestHash({ id }), 48 * 3600 * 1000,
        () => ctx.print.enqueue(id, 1, { userId: null, kind: 'kiosk', requestId: reply.requestId }));
      return reply.code(202).send(out.result);
    } catch (err) { return sendQueueError(reply, err); }
  });

  // Ticket issuance: anonymous kiosk or authenticated reception desk (desk.issue) / admin.
  app.post(
    '/api/tickets',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } as Record<string, unknown> },
    async (req, reply) => {
      const body = (req.body ?? {}) as { reasonId?: string; priority?: number; source?: 'kiosk' | 'desk' };
      if (!body.reasonId || typeof body.reasonId !== 'string') {
        return reply.code(400).send({ error: { code: 'VALIDATION', message: 'reasonId is required' } });
      }
      const user = loadUser(ctx.db, req.cookies?.[SESSION_COOKIE]);
      const isPrivilegedRequest = body.source === 'desk' || body.priority === 10;
      if (user && isPrivilegedRequest) {
        if (!originAllowed(req.headers.origin, req.headers.host, req.headers['x-forwarded-host'] as string | undefined, ctx.config.trustProxy)) {
          return reply.code(403).send({ error: { code: 'ORIGIN', message: 'Cross-origin request forbidden' } });
        }
        const csrfHeader = req.headers['x-csrf-token'];
        if (typeof csrfHeader !== 'string' || csrfHeader !== user.csrfToken) {
          return reply.code(403).send({ error: { code: 'CSRF', message: 'Invalid CSRF token' } });
        }
      }
      const isStaffIssue = !!user && (user.role === 'admin' || user.capabilities.includes('desk.issue'));
      if (user && !isStaffIssue && body.source === 'desk') {
        return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Missing desk.issue capability' } });
      }
      if (body.priority === 10) {
        const canPriority = !!user && (user.role === 'admin' || user.capabilities.includes('desk.priority'));
        if (!canPriority) return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Priority boost requires desk.priority capability or admin role' } });
      }
      const idemKey = requireIdempotencyKey(req, reply);
      if (!idemKey) return;
      const source: 'kiosk' | 'desk' = isStaffIssue && body.source === 'desk' ? 'desk' : 'kiosk';
      const hash = requestHash(body);
      const actor = user ? { userId: user.id, displayName: user.displayName, isAdmin: user.role === 'admin', requestId: reply.requestId } : undefined;
      let out;
      try {
        out = runIdempotent(ctx.db, 'issue', idemKey, hash, 48 * 3600 * 1000, () => issueTicket(ctx.db, { source, reasonId: body.reasonId!, priority: body.priority, actor }));
      } catch (err) {
        return sendQueueError(reply, err);
      }
      // NOTE: both issueTicket and runIdempotent open transactions (better-sqlite3 uses savepoints).
      if (!out.replay) ctx.bus.publishAll(out.result.envelopes);
      const settings = getSettings(ctx.db);
      let printJobId: string | null = null;
      const autoPrint = source === 'kiosk' && settings.kiosk.autoPrint && settings.print.enabled && settings.kiosk.printMethod !== 'browser';
      if (autoPrint) {
        try {
          if (!out.replay) printJobId = ctx.print.enqueue(out.result.issued.ticketId, 1, { userId: null, kind: 'kiosk', requestId: reply.requestId }).jobId;
          else printJobId = ctx.print.jobsForTicket(out.result.issued.ticketId)[0]?.id ?? null;
        } catch (err) {
          req.log.warn({ err, ticketId: out.result.issued.ticketId }, 'Auto-print unavailable; ticket issued');
        }
      }
      return { ...out.result.issued, replay: out.replay, printJobId, autoPrint: printJobId !== null };
    },
  );
}

function catalogVersion(ctx: ServerCtx): number {
  const row = ctx.db.prepare('SELECT MAX(updated_at) AS v FROM reasons').get() as { v: number | null };
  return row.v ?? 0;
}

export function sendQueueError(reply: import('fastify').FastifyReply, err: unknown) {
  const e = err as { statusCode?: number; code?: string; message?: string };
  const status = e.statusCode ?? 500;
  if (status >= 500) console.error('queue error', err);
  return reply.code(status).send({ error: { code: e.code ?? 'INTERNAL', message: e.message ?? 'Internal server error' }, requestId: reply.requestId });
}