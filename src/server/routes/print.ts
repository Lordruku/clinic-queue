// Маршруты печати: POST /print (идемпотентный), статус задания, явный повтор.
import type { FastifyInstance } from 'fastify';
import { requireIdempotencyKey, requireUser, requestHash, runIdempotent, type ServerCtx } from './helpers';
import { sendQueueError } from './public';

export function registerPrintRoutes(app: FastifyInstance, ctx: ServerCtx): void {
  app.post('/print', async (req, reply) => {
    const user = requireUser(req, reply, { mutation: true, capability: 'desk.issue' });
    if (!user) return;
    const body = (req.body ?? {}) as { ticketId?: string; copies?: number };
    if (!body.ticketId) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'ticketId is required' } });
    const key = requireIdempotencyKey(req, reply);
    if (!key) return;
    try {
      const out = runIdempotent(ctx.db, `print:${user.id}`, key, requestHash(body), 48 * 3600 * 1000, () =>
        ctx.print.enqueue(body.ticketId!, Number(body.copies) || 1, { userId: user.id, kind: 'user', requestId: reply.requestId }),
      );
      return reply.code(202).send(out.result);
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  app.get('/api/print-jobs/:id', async (req, reply) => {
    const user = requireUser(req, reply, { mutation: false, capability: 'desk.issue' });
    if (!user) return;
    const { id } = req.params as { id: string };
    const job = ctx.print.getJob(id);
    if (!job) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Print job not found' } });
    return job;
  });

  app.post('/api/print-jobs/:id/retry', async (req, reply) => {
    const user = requireUser(req, reply, { mutation: true, capability: 'desk.issue' });
    if (!user) return;
    const { id } = req.params as { id: string };
    try {
      return ctx.print.retry(id, { userId: user.id, requestId: reply.requestId });
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  app.get('/api/print/health', async (req, reply) => {
    const user = requireUser(req, reply, { mutation: false, capability: 'desk.issue' });
    if (!user) return;
    return ctx.print.health();
  });
}
