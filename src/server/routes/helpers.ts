// Общие помощники маршрутов: контекст, охрана ролей, CSRF/Origin, ошибки, идемпотентность.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import crypto from 'node:crypto';
import type { Db } from '../db/connection';
import type { AppConfig } from '../config';
import { EventBus } from '../services/events';
import type { PrintService } from '../printing/print-service';
import { getSession, SESSION_COOKIE } from '../security/sessions';
import { hashPassword, verifyPassword } from '../security/passwords';
import { badRequest, conflict, notFound } from '../services/catalog';
import { nowMs, sha256, uuid } from '../util/time';
import type { Capability, UserDto, UserRole } from '../../shared/dto';

export interface ServerCtx {
  config: AppConfig;
  db: Db;
  bus: EventBus;
  print: PrintService;
}

export interface AuthedUser {
  id: string;
  login: string;
  displayName: string;
  role: UserRole;
  capabilities: Capability[];
  windowId: string | null;
  mustChangePassword: boolean;
  sessionHash: string;
  csrfToken: string;
}

export function userDto(u: AuthedUser): UserDto {
  return {
    id: u.id,
    login: u.login,
    displayName: u.displayName,
    role: u.role,
    capabilities: u.capabilities,
    windowId: u.windowId,
    enabled: true,
    mustChangePassword: u.mustChangePassword,
  };
}

export function loadUser(db: Db, token: string | undefined): AuthedUser | null {
  const session = getSession(db, token);
  if (!session) return null;
  const row = db
    .prepare('SELECT id, login, display_name, role, capabilities_json, window_id, enabled, must_change_password FROM users WHERE id = ?')
    .get(session.userId) as
    | { id: string; login: string; display_name: string; role: UserRole; capabilities_json: string; window_id: string | null; enabled: number; must_change_password: number }
    | undefined;
  if (!row || row.enabled !== 1) return null;
  let capabilities: Capability[] = [];
  try {
    capabilities = JSON.parse(row.capabilities_json);
  } catch {
    capabilities = [];
  }
  return {
    id: row.id,
    login: row.login,
    displayName: row.display_name,
    role: row.role,
    capabilities,
    windowId: row.window_id,
    mustChangePassword: row.must_change_password === 1,
    sessionHash: session.tokenHash,
    csrfToken: session.csrfToken,
  };
}

/**
 * Same-origin check: compares Origin hostname against Host (and optionally
 * X-Forwarded-Host only when TRUST_PROXY=1 is explicitly configured).
 */
export function originAllowed(
  origin: string | undefined,
  host: string | undefined,
  xForwardedHost?: string | string[] | undefined,
  trustProxy = false,
): boolean {
  if (!origin) return true; // non-browser clients (e.g. curl) without Origin header
  if (!host && (!trustProxy || !xForwardedHost)) return false;

  const strip = (h: string): string => {
    try {
      const parsed = new URL(h.includes('://') ? h : `http://${h}`);
      return parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    } catch {
      return h.split(':')[0].toLowerCase().replace(/^\[|\]$/g, '');
    }
  };

  const o = strip(origin);
  const candidates: string[] = [];
  if (host) candidates.push(host);
  if (trustProxy && xForwardedHost) {
    if (Array.isArray(xForwardedHost)) candidates.push(...xForwardedHost);
    else candidates.push(...xForwardedHost.split(','));
  }

  const isLoopback = (name: string) => ['localhost', '127.0.0.1', '::1', '0.0.0.0'].includes(name);

  for (const cand of candidates) {
    const h = strip(cand.trim());
    if (o === h) return true;
    if (isLoopback(o) && isLoopback(h)) return true;
  }
  return false;
}

/** Requires authentication; enforces Origin and CSRF on mutating requests. */
export function requireUser(
  req: FastifyRequest,
  reply: FastifyReply,
  opts: { mutation?: boolean; admin?: boolean; capability?: Capability; allowPasswordChange?: boolean } = {},
): AuthedUser | null {
  const ctx = (req.server as FastifyInstance).$ctx;
  const token = req.cookies?.[SESSION_COOKIE];
  const user = loadUser(ctx.db, token);
  if (!user) {
    reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' }, requestId: reply.requestId });
    return null;
  }
  if (opts.mutation) {
    if (!originAllowed(req.headers.origin, req.headers.host, req.headers['x-forwarded-host'] as string | undefined, ctx.config.trustProxy)) {
      reply.code(403).send({ error: { code: 'ORIGIN', message: 'Cross-origin request forbidden' }, requestId: reply.requestId });
      return null;
    }
    const csrfHeader = req.headers['x-csrf-token'];
    if (typeof csrfHeader !== 'string' || csrfHeader !== user.csrfToken) {
      reply.code(403).send({ error: { code: 'CSRF', message: 'Invalid CSRF token' }, requestId: reply.requestId });
      return null;
    }
  }
  if (opts.admin && user.role !== 'admin') {
    reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Administrator access required' }, requestId: reply.requestId });
    return null;
  }
  if (opts.capability && !(opts.capability === 'operator.call' && user.role === 'operator') && user.role !== 'admin' && !user.capabilities.includes(opts.capability)) {
    reply.code(403).send({ error: { code: 'FORBIDDEN', message: `Missing required capability: ${opts.capability}` }, requestId: reply.requestId });
    return null;
  }
  if (user.mustChangePassword && !opts.allowPasswordChange) {
    reply.code(403).send({ error: { code: 'PASSWORD_CHANGE_REQUIRED', message: 'Temporary password must be changed' }, requestId: reply.requestId });
    return null;
  }
  return user;
}

/** Как requireUser, но разрешает работать при mustChangePassword (для смены пароля и logout). */
export function requireUserAllowTemp(req: FastifyRequest, reply: FastifyReply, opts: { mutation?: boolean } = {}): AuthedUser | null {
  return requireUser(req, reply, { ...opts, allowPasswordChange: true });
}

export function actorFrom(user: AuthedUser, requestId?: string) {
  return { userId: user.id, displayName: user.displayName, isAdmin: user.role === 'admin', sessionHash: user.sessionHash, requestId };
}

// ---------- Идемпотентность ----------

export function requireIdempotencyKey(req: FastifyRequest, reply: FastifyReply): string | null {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || key.length < 8 || key.length > 64) {
    reply.code(400).send({ error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Idempotency-Key header (8-64 characters) is required' }, requestId: reply.requestId });
    return null;
  }
  return key;
}

export function requestHash(body: unknown): string {
  return sha256(JSON.stringify(body ?? null));
}

export interface IdempotentOutcome<T> {
  replay: boolean;
  result: T;
}

/**
 * Повтор ключа с тем же телом возвращает сохранённый ответ; с другим телом — 409.
 * fn выполняется в той же транзакции, что и запись ключа.
 */
export function runIdempotent<T>(db: Db, scope: string, key: string, bodyHash: string, ttlMs: number, fn: () => T): IdempotentOutcome<T> {
  return db.transaction((): IdempotentOutcome<T> => {
    const existing = db.prepare('SELECT request_hash, response_json FROM idempotency_keys WHERE scope = ? AND key = ?').get(scope, key) as
      | { request_hash: string; response_json: string }
      | undefined;
    if (existing) {
      if (existing.request_hash !== bodyHash) throw conflict('Idempotency-Key already used with a different payload', 'IDEMPOTENCY_MISMATCH');
      return { replay: true, result: JSON.parse(existing.response_json) as T };
    }
    const result = fn();
    db.prepare('INSERT INTO idempotency_keys (scope, key, request_hash, response_json, expires_at) VALUES (?,?,?,?,?)').run(
      scope,
      key,
      bodyHash,
      JSON.stringify(result),
      nowMs() + ttlMs,
    );
    return { replay: false, result };
  }).immediate();
}

export function cleanupIdempotency(db: Db): void {
  db.prepare('DELETE FROM idempotency_keys WHERE expires_at < ?').run(nowMs());
}

// ---------- Ошибки ----------

export function httpError(statusCode: number, code: string, message: string): Error & { statusCode: number; code: string } {
  const err = new Error(message) as Error & { statusCode: number; code: string };
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

export { badRequest, conflict, notFound, hashPassword, verifyPassword, uuid };