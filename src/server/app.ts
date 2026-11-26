// Fastify-приложение: плагины, маршруты, статика SPA, обработка ошибок.
import { registerFaviconRoutes } from './routes/favicon';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import { getSession, SESSION_COOKIE } from './security/sessions';
import websocket from '@fastify/websocket';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AppConfig } from './config';
import type { Db } from './db/connection';
import { EventBus } from './services/events';
import type { PrintService } from './printing/print-service';
import { registerAuthRoutes } from './routes/auth';
import { registerPublicRoutes } from './routes/public';
import { registerQueueRoutes } from './routes/queue';
import { registerAdminRoutes } from './routes/admin';
import { registerPrintRoutes } from './routes/print';
import { registerWsRoute } from './realtime/ws';
import type { ServerCtx } from './routes/helpers';

declare module 'fastify' {
  interface FastifyInstance {
    $ctx: ServerCtx;
  }
  interface FastifyReply {
    requestId: string;
  }
}

export interface BuildAppOptions {
  config: AppConfig;
  db: Db;
  bus: EventBus;
  print: PrintService;
  webRoot: string;
}

export async function buildApp(opts: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 256 * 1024 });
  const ctx: ServerCtx = { config: opts.config, db: opts.db, bus: opts.bus, print: opts.print };
  app.$ctx = ctx;

  const extractSessionToken = (req: { cookies?: Record<string, string | undefined>; headers: { cookie?: string } }): string | undefined => {
    if (req.cookies?.[SESSION_COOKIE]) return req.cookies[SESSION_COOKIE];
    const header = req.headers.cookie;
    if (typeof header !== 'string' || !header) return undefined;
    for (const part of header.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      if (part.slice(0, idx).trim() === SESSION_COOKIE) {
        const raw = part.slice(idx + 1).trim();
        try { return decodeURIComponent(raw); } catch { return raw; }
      }
    }
    return undefined;
  };

  await app.register(cookie);
  await app.register(rateLimit, {
    global: true,
    max: 2000,
    timeWindow: '1 minute',
    allowList: (req) => {
      // Static assets, SPA routes, favicon, and health checks do not consume API quota.
      if (!req.url.startsWith('/api/')) return true;
      if (req.url.startsWith('/api/public/favicon')) return true;
      // Never exempt authentication attempts from rate limiting.
      if (req.url.startsWith('/api/auth/login')) return false;
      // Only verified active staff sessions bypass the shared per-IP kiosk quota.
      const token = extractSessionToken(req);
      return Boolean(token && getSession(ctx.db, token));
    },
    errorResponseBuilder: (_req, context) => ({ statusCode: context.statusCode, code: 'RATE_LIMIT', message: 'Too many requests' }),
  });
  await app.register(websocket, { options: { maxPayload: 16 * 1024 } });

  app.addHook('onRequest', async (_req, reply) => {
    (reply as { requestId: string }).requestId = crypto.randomUUID();
  });

  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/api/') && !req.url.startsWith('/api/public/favicon')) {
      reply.header('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      reply.header('Pragma', 'no-cache');
      reply.header('Expires', '0');
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    const e = err as { statusCode?: number; code?: string; message?: string; validation?: unknown };
    const status = e.statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    const code = status === 429 ? 'RATE_LIMIT' : e.code && !e.validation ? e.code : status === 400 && e.validation ? 'VALIDATION' : 'INTERNAL';
    void reply.code(status >= 400 ? status : 500).send({
      error: { code, message: status >= 500 ? 'Internal server error' : e.message ?? 'Request error' },
      requestId: (reply as { requestId?: string }).requestId,
    });
  });

  app.get('/health/live', async () => ({ ok: true }));
  app.get('/health/ready', async (_req, reply) => {
    try {
      ctx.db.prepare('SELECT 1 AS ok').get();
      return { ok: true };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });

  registerFaviconRoutes(app, ctx);
  registerAuthRoutes(app, ctx);
  registerPublicRoutes(app, ctx);
  registerQueueRoutes(app, ctx);
  registerAdminRoutes(app, ctx);
  registerPrintRoutes(app, ctx);
  registerWsRoute(app, ctx);

  await app.register(fastifyStatic, {
    root: opts.webRoot,
    prefix: '/',
    index: ['index.html'],
    // wildcard: true — файлы читаются с диска по запросу, поэтому после пересборки
    // фронтенда (новые хэши в assets/) ничего 404 не отдаёт и перезапуск не нужен.
    // С wildcard: false @fastify/static строит список файлов на старте.
    wildcard: true,
  });

  // SPA fallback: GET without file extension outside API routes returns index.html.
  app.setNotFoundHandler((req, reply) => {
    if (req.method !== 'GET' || req.url.startsWith('/api') || req.url.startsWith('/print') || req.url.startsWith('/health') || req.url.startsWith('/ws')) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' }, requestId: (reply as { requestId?: string }).requestId });
    }
    if (path.extname(req.url.split('?')[0])) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Resource not found' } });
    }
    return reply.sendFile('index.html');
  });

  return app;
}
