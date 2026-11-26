// Аутентификация: сессионные cookie, scrypt, CSRF, смена временного пароля.
import type { FastifyInstance } from 'fastify';
import { SESSION_COOKIE, createSession, revokeSession, revokeOtherSessions } from '../security/sessions';
import { hashPassword, verifyPassword } from '../security/passwords';
import { insertAudit } from '../services/events';
import { releaseLeasesBySession } from '../services/lease';
import { loadUser, requireUser, requireUserAllowTemp, userDto, type ServerCtx, originAllowed } from './helpers';
import { nowMs } from '../util/time';
import type { Capability, UserRole } from '../../shared/dto';

export function registerAuthRoutes(app: FastifyInstance, ctx: ServerCtx): void {
  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } as Record<string, unknown> },
    async (req, reply) => {
      const body = (req.body ?? {}) as { login?: string; password?: string };
      const login = (body.login || '').trim().toLowerCase();
      const password = body.password || '';
      if (!originAllowed(req.headers.origin, req.headers.host, req.headers['x-forwarded-host'] as string | undefined, ctx.config.trustProxy)) {
        return reply.code(403).send({ error: { code: 'ORIGIN', message: 'Cross-origin request forbidden' } });
      }
      const row = login
        ? (ctx.db
            .prepare('SELECT id, login, display_name, role, capabilities_json, window_id, enabled, password_hash, must_change_password FROM users WHERE login = ?')
            .get(login) as
            | {
                id: string;
                login: string;
                display_name: string;
                role: UserRole;
                capabilities_json: string;
                window_id: string | null;
                enabled: number;
                password_hash: string;
                must_change_password: number;
              }
            | undefined)
        : undefined;
      if (!row || row.enabled !== 1 || !verifyPassword(password, row.password_hash)) {
        return reply.code(401).send({ error: { code: 'BAD_CREDENTIALS', message: 'Invalid username or password' } });
      }
      const { token, csrfToken } = createSession(ctx.db, row.id, ctx.config.sessionTtlMs);
      reply.cookie(SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: Math.floor(ctx.config.sessionTtlMs / 1000),
        secure: req.protocol === 'https',
      });
      insertAudit(ctx.db, { actorUserId: row.id, actorKind: 'user', action: 'auth.login', entityType: 'user', entityId: row.id, requestId: reply.requestId });
      let capabilities: Capability[] = [];
      try {
        capabilities = JSON.parse(row.capabilities_json);
      } catch {
        capabilities = [];
      }
      const window = row.window_id ? (ctx.db.prepare('SELECT * FROM windows WHERE id = ?').get(row.window_id) as { id: string; number: string; name: string | null; enabled: number; version: number } | undefined) : null;
      return {
        user: {
          id: row.id,
          login: row.login,
          displayName: row.display_name,
          role: row.role,
          capabilities,
          windowId: row.window_id,
          enabled: true,
          mustChangePassword: row.must_change_password === 1,
        },
        csrfToken,
        window: window ? { id: window.id, number: window.number, name: window.name, enabled: window.enabled === 1, serviceIds: serviceIdsOf(ctx, window.id), version: window.version } : null,
      };
    },
  );

  app.get('/api/auth/me', async (req, reply) => {
    const user = loadUser(ctx.db, req.cookies?.[SESSION_COOKIE]);
    if (!user) return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'No active session' } });
    const window = user.windowId ? (ctx.db.prepare('SELECT * FROM windows WHERE id = ?').get(user.windowId) as { id: string; number: string; name: string | null; enabled: number; version: number } | undefined) : null;
    const lease = ctx.db.prepare('SELECT window_id, expires_at FROM operator_leases WHERE user_id = ? AND expires_at > ?').get(user.id, nowMs()) as
      | { window_id: string; expires_at: number }
      | undefined;
    return {
      user: userDto(user),
      csrfToken: user.csrfToken,
      window: window ? { id: window.id, number: window.number, name: window.name, enabled: window.enabled === 1, serviceIds: serviceIdsOf(ctx, window.id), version: window.version } : null,
      lease: lease ? { windowId: lease.window_id, expiresAt: lease.expires_at } : null,
    };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const user = requireUserAllowTemp(req, reply, { mutation: true });
    if (!user) return;
    revokeSession(ctx.db, user.sessionHash);
    const releasedWindows = releaseLeasesBySession(ctx.db, user.sessionHash);
    ctx.bus.closeSocketsOfUser(user.id, 'logout');
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'auth.logout', entityType: 'user', entityId: user.id, requestId: reply.requestId });
    return { ok: true, releasedWindows };
  });

  app.post('/api/auth/change-password', async (req, reply) => {
    const user = loadUser(ctx.db, req.cookies?.[SESSION_COOKIE]);
    if (!user) return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'No active session' } });
    if (!originAllowed(req.headers.origin, req.headers.host, req.headers['x-forwarded-host'] as string | undefined, ctx.config.trustProxy)) {
      return reply.code(403).send({ error: { code: 'ORIGIN', message: 'Cross-origin request forbidden' } });
    }
    if (req.headers['x-csrf-token'] !== user.csrfToken) {
      return reply.code(403).send({ error: { code: 'CSRF', message: 'Invalid CSRF token' } });
    }
    const body = (req.body ?? {}) as { currentPassword?: string; newPassword?: string };
    const newPassword = body.newPassword || '';
    if (newPassword.length < 8) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'New password must be at least 8 characters' } });
    const row = ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as { password_hash: string };
    if (!verifyPassword(body.currentPassword || '', row.password_hash)) {
      return reply.code(403).send({ error: { code: 'BAD_CREDENTIALS', message: 'Current password is incorrect' } });
    }
    const now = nowMs();
    ctx.db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?').run(hashPassword(newPassword), now, user.id);
    revokeOtherSessions(ctx.db, user.id, user.sessionHash);
    insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'auth.change_password', entityType: 'user', entityId: user.id, requestId: reply.requestId });
    return { ok: true };
  });
}

function serviceIdsOf(ctx: ServerCtx, windowId: string): string[] {
  return (ctx.db.prepare('SELECT service_id FROM window_services WHERE window_id = ?').all(windowId) as { service_id: string }[]).map((r) => r.service_id);
}