// Административные маршруты: дерево причин, услуги, окна, пользователи, настройки, статистика, аудит.
import type { FastifyInstance, FastifyReply } from 'fastify';
import { createReason, deleteReason, listAllReasons, moveReason, patchReason } from '../services/catalog';
import { getSettings, getSettingsVersions, publicSettings, saveSettings, validateSettingsPatch } from '../services/settings';
import { insertAudit, insertEvent } from '../services/events';
import { actorFrom, hashPassword, requireUser, uuid, type ServerCtx } from './helpers';
import { revokeAllSessions } from '../security/sessions';
import { nowMs } from '../util/time';
import { currentBusinessDate } from '../services/queue';
import { createDriver } from '../printing/drivers/mock-driver';
import { sendQueueError } from './public';
import type { Capability, NodeType, UserRole } from '../../shared/dto';

function adminOnly(req: Parameters<typeof requireUser>[0], reply: FastifyReply) {
  return requireUser(req, reply, { mutation: false, admin: true });
}
function adminMutation(req: Parameters<typeof requireUser>[0], reply: FastifyReply) {
  return requireUser(req, reply, { mutation: true, admin: true });
}

function emit(ctx: ServerCtx, type: import('../../shared/dto').WsEventType, payload: Record<string, unknown>): void {
  const envelope = ctx.db.transaction(() => insertEvent(ctx.db, type, payload))();
  ctx.bus.publish(envelope);
}

export function registerAdminRoutes(app: FastifyInstance, ctx: ServerCtx): void {
  // ---------- Дерево причин ----------

  app.get('/api/admin/reasons', async (req, reply) => {
    if (!adminOnly(req, reply)) return;
    const items = listAllReasons(ctx.db).map((n) => ({
      ...n,
      childCount: (ctx.db.prepare('SELECT COUNT(*) AS c FROM reasons WHERE parent_id = ?').get(n.id) as { c: number }).c,
      usedCount: (ctx.db.prepare('SELECT COUNT(*) AS c FROM tickets WHERE reason_id = ?').get(n.id) as { c: number }).c,
    }));
    return { items };
  });

  app.post('/api/admin/reasons', async (req, reply) => {
    const user = adminMutation(req, reply);
    if (!user) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    try {
      const node = ctx.db.transaction(() => {
        const created = createReason(ctx.db, {
          parentId: (body.parentId as string) ?? null,
          nodeType: body.nodeType as NodeType,
          serviceId: (body.serviceId as string) ?? null,
          title: String(body.title ?? ''),
          subtitle: (body.subtitle as string) ?? null,
          confirmationText: (body.confirmationText as string) ?? null,
          iconKey: (body.iconKey as string) ?? null,
          color: (body.color as string) ?? null,
        });
        insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'reason.create', entityType: 'reason', entityId: created.id, after: created, requestId: reply.requestId });
        return created;
      })();
      emit(ctx, 'catalog.changed', {});
      return node;
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  app.patch('/api/admin/reasons/:id', async (req, reply) => {
    const user = adminMutation(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as Record<string, unknown>;
    try {
      const node = ctx.db.transaction(() => {
        const updated = patchReason(ctx.db, id, {
          title: body.title as string | undefined,
          subtitle: (body.subtitle as string | null | undefined) ?? undefined,
          confirmationText: (body.confirmationText as string | null | undefined) ?? undefined,
          iconKey: (body.iconKey as string | null | undefined) ?? undefined,
          color: (body.color as string | null | undefined) ?? undefined,
          enabled: body.enabled as boolean | undefined,
          serviceId: (body.serviceId as string | null | undefined) ?? undefined,
          version: body.version as number | undefined,
        });
        insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'reason.patch', entityType: 'reason', entityId: id, after: updated, requestId: reply.requestId });
        return updated;
      })();
      emit(ctx, 'catalog.changed', {});
      return node;
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  app.post('/api/admin/reasons/:id/move', async (req, reply) => {
    const user = adminMutation(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { parentId?: string | null; beforeId?: string | null; version?: number };
    try {
      const node = ctx.db.transaction(() => {
        const moved = moveReason(ctx.db, id, body.parentId ?? null, body.beforeId ?? null, Number(body.version ?? 0));
        insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'reason.move', entityType: 'reason', entityId: id, after: { parentId: moved.parentId }, requestId: reply.requestId });
        return moved;
      })();
      emit(ctx, 'catalog.changed', {});
      return node;
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  app.delete('/api/admin/reasons/:id', async (req, reply) => {
    const user = adminMutation(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    try {
      ctx.db.transaction(() => {
        deleteReason(ctx.db, id);
        insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'reason.delete', entityType: 'reason', entityId: id, requestId: reply.requestId });
      })();
      emit(ctx, 'catalog.changed', {});
      return { ok: true };
    } catch (err) {
      return sendQueueError(reply, err);
    }
  });

  // ---------- Услуги ----------

  app.get('/api/admin/services', async (req, reply) => {
    if (!adminOnly(req, reply)) return;
    return { items: allServices(ctx) };
  });

  app.post('/api/admin/services', async (req, reply) => {
    const user = adminMutation(req, reply);
    if (!user) return;
    const body = (req.body ?? {}) as { name?: string; prefix?: string; defaultDurationSec?: number; basePriority?: number; description?: string };
    if (body.basePriority !== undefined && (!Number.isInteger(body.basePriority) || body.basePriority < 0 || body.basePriority > 100)) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'basePriority: integer 0-100 expected' } });
    const name = (body.name || '').trim();
    const prefix = (body.prefix || '').trim().toUpperCase();
    if (!name || name.length > 120) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'name: 1-120 characters required' } });
    if (!/^[A-ZА-ЯЁ]{1,3}$/.test(prefix)) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'prefix: 1-3 letters (A-Z or Cyrillic) required' } });
    if (ctx.db.prepare('SELECT id FROM services WHERE prefix = ?').get(prefix)) return reply.code(409).send({ error: { code: 'PREFIX_TAKEN', message: 'Prefix is already in use' } });
    const id = uuid();
    const now = nowMs();
    ctx.db
      .prepare(
        `INSERT INTO services (id, name, prefix, enabled, default_duration_sec, base_priority, description, version, created_at, updated_at)
         VALUES (?,?,?,1,?,?,?,1,?,?)`,
      )
      .run(id, name, prefix, clampInt(body.defaultDurationSec, 30, 3600, 300), body.basePriority ?? 0, (body.description || '').trim() || null, now, now);
    insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'service.create', entityType: 'service', entityId: id, after: { name, prefix }, requestId: reply.requestId });
    emit(ctx, 'catalog.changed', {});
    return serviceById(ctx, id);
  });

  app.patch('/api/admin/services/:id', async (req, reply) => {
    const user = adminMutation(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const current = serviceById(ctx, id);
    if (!current) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Service not found' } });
    const body = (req.body ?? {}) as { name?: string; enabled?: boolean; defaultDurationSec?: number; basePriority?: number; description?: string | null; version?: number };
    if (body.version !== undefined && body.version !== current.version) return reply.code(409).send({ error: { code: 'VERSION_CONFLICT', message: 'Service was modified by another administrator' } });
    if (body.basePriority !== undefined && (!Number.isInteger(body.basePriority) || body.basePriority < 0 || body.basePriority > 100)) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'basePriority: integer 0-100 expected' } });
    const name = body.name !== undefined ? (body.name || '').trim() : current.name;
    if (!name || name.length > 120) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'name: 1-120 characters required' } });
    ctx.db
      .prepare('UPDATE services SET name=?, enabled=?, default_duration_sec=?, base_priority=?, description=?, version=version+1, updated_at=? WHERE id=?')
      .run(name, body.enabled === undefined ? (current.enabled ? 1 : 0) : body.enabled ? 1 : 0, clampInt(body.defaultDurationSec, 30, 3600, current.defaultDurationSec), body.basePriority ?? current.basePriority, body.description !== undefined ? (body.description || '').trim() || null : current.description, nowMs(), id);
    insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'service.patch', entityType: 'service', entityId: id, before: current, requestId: reply.requestId });
    emit(ctx, 'catalog.changed', {});
    return serviceById(ctx, id);
  });

  app.delete('/api/admin/services/:id', async (req, reply) => {
    const user = adminMutation(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const used = (ctx.db.prepare('SELECT COUNT(*) AS c FROM tickets WHERE service_id = ?').get(id) as { c: number }).c;
    if (used > 0) return reply.code(409).send({ error: { code: 'IN_USE', message: 'Service is referenced by tickets; disable it instead' } });
    const inReasons = (ctx.db.prepare('SELECT COUNT(*) AS c FROM reasons WHERE service_id = ?').get(id) as { c: number }).c;
    if (inReasons > 0) return reply.code(409).send({ error: { code: 'IN_USE', message: 'Service is referenced by reason buttons; unlink them first' } });
    ctx.db.prepare('DELETE FROM window_services WHERE window_id IN (SELECT id FROM windows) AND service_id = ?').run(id);
    ctx.db.prepare('DELETE FROM services WHERE id = ?').run(id);
    insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'service.delete', entityType: 'service', entityId: id, requestId: reply.requestId });
    emit(ctx, 'catalog.changed', {});
    return { ok: true };
  });

  // ---------- Окна ----------

  app.get('/api/admin/windows', async (req, reply) => {
    if (!adminOnly(req, reply)) return;
    return { items: allWindows(ctx) };
  });

  app.post('/api/admin/windows', async (req, reply) => {
    const user = adminMutation(req, reply);
    if (!user) return;
    const body = (req.body ?? {}) as { number?: string; name?: string; serviceIds?: string[] };
    const number = (body.number || '').trim();
    if (!number || number.length > 8) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'number: 1-8 characters required' } });
    if (ctx.db.prepare('SELECT id FROM windows WHERE number = ?').get(number)) return reply.code(409).send({ error: { code: 'NUMBER_TAKEN', message: 'Window number already exists' } });
    const id = uuid();
    const now = nowMs();
    ctx.db.prepare('INSERT INTO windows (id, number, name, enabled, version, created_at, updated_at) VALUES (?,?,?,1,1,?,?)').run(id, number, (body.name || '').trim() || null, now, now);
    setWindowServices(ctx, id, body.serviceIds ?? []);
    insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'window.create', entityType: 'window', entityId: id, after: { number }, requestId: reply.requestId });
    emit(ctx, 'window.updated', { windowId: id });
    return windowById(ctx, id);
  });

  app.patch('/api/admin/windows/:id', async (req, reply) => {
    const user = adminMutation(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const current = windowById(ctx, id);
    if (!current) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Window not found' } });
    const body = (req.body ?? {}) as { number?: string; name?: string | null; enabled?: boolean; version?: number };
    if (body.version !== undefined && body.version !== current.version) return reply.code(409).send({ error: { code: 'VERSION_CONFLICT', message: 'Window was modified by another administrator' } });
    const activeTicket = ctx.db.prepare("SELECT id FROM tickets WHERE window_id = ? AND status IN ('called','serving')").get(id);
    if (body.enabled === false && activeTicket) return reply.code(409).send({ error: { code: 'WINDOW_BUSY', message: 'Window has an active ticket; complete it first' } });
    const number = body.number !== undefined ? (body.number || '').trim() : current.number;
    if (!number || number.length > 8) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'number: 1-8 characters required' } });
    const dup = ctx.db.prepare('SELECT id FROM windows WHERE number = ? AND id != ?').get(number, id);
    if (dup) return reply.code(409).send({ error: { code: 'NUMBER_TAKEN', message: 'Window number already exists' } });
    ctx.db
      .prepare('UPDATE windows SET number=?, name=?, enabled=?, version=version+1, updated_at=? WHERE id=?')
      .run(number, body.name !== undefined ? (body.name || '').trim() || null : current.name, body.enabled === undefined ? (current.enabled ? 1 : 0) : body.enabled ? 1 : 0, nowMs(), id);
    insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'window.patch', entityType: 'window', entityId: id, before: current, after: windowById(ctx, id), requestId: reply.requestId });
    emit(ctx, 'window.updated', { windowId: id });
    return windowById(ctx, id);
  });

  app.put('/api/admin/windows/:id/services', async (req, reply) => {
    const user = adminMutation(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    if (!windowById(ctx, id)) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Window not found' } });
    const activeTicket = ctx.db.prepare("SELECT id FROM tickets WHERE window_id = ? AND status IN ('called','serving')").get(id);
    if (activeTicket) return reply.code(409).send({ error: { code: 'WINDOW_BUSY', message: 'Window has an active ticket; complete it first' } });
    const body = (req.body ?? {}) as { serviceIds?: string[] };
    const ids = Array.isArray(body.serviceIds) ? body.serviceIds : [];
    for (const sid of ids) if (!ctx.db.prepare('SELECT id FROM services WHERE id = ?').get(sid)) return reply.code(400).send({ error: { code: 'VALIDATION', message: `Service ${sid} not found` } });
    setWindowServices(ctx, id, ids);
    insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'window.services', entityType: 'window', entityId: id, after: { serviceIds: ids }, requestId: reply.requestId });
    emit(ctx, 'window.updated', { windowId: id });
    return windowById(ctx, id);
  });

  app.delete('/api/admin/windows/:id', async (req, reply) => {
    const user = adminMutation(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };
    const used = (ctx.db.prepare('SELECT COUNT(*) AS c FROM tickets WHERE window_id = ?').get(id) as { c: number }).c;
    if (used > 0) return reply.code(409).send({ error: { code: 'IN_USE', message: 'Window is referenced by tickets; disable it instead' } });
    const assigned = (ctx.db.prepare('SELECT COUNT(*) AS c FROM users WHERE window_id = ?').get(id) as { c: number }).c;
    if (assigned > 0) return reply.code(409).send({ error: { code: 'IN_USE', message: 'Users are still assigned to this window' } });
    ctx.db.prepare('DELETE FROM window_services WHERE window_id = ?').run(id);
    ctx.db.prepare('DELETE FROM windows WHERE id = ?').run(id);
    insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'window.delete', entityType: 'window', entityId: id, requestId: reply.requestId });
    emit(ctx, 'window.updated', { windowId: id });
    return { ok: true };
  });

  // ---------- Пользователи ----------

  app.get('/api/admin/users', async (req, reply) => {
    if (!adminOnly(req, reply)) return;
    const items = (
      ctx.db.prepare('SELECT id, login, display_name, role, capabilities_json, window_id, enabled, must_change_password FROM users ORDER BY login').all() as {
        id: string;
        login: string;
        display_name: string;
        role: UserRole;
        capabilities_json: string;
        window_id: string | null;
        enabled: number;
        must_change_password: number;
      }[]
    ).map((u) => ({
      id: u.id,
      login: u.login,
      displayName: u.display_name,
      role: u.role,
      capabilities: safeParseArray(u.capabilities_json),
      windowId: u.window_id,
      enabled: u.enabled === 1,
      mustChangePassword: u.must_change_password === 1,
    }));
    return { items };
  });

  app.post('/api/admin/users', async (req, reply) => {
    const user = adminMutation(req, reply);
    if (!user) return;
    const body = (req.body ?? {}) as { login?: string; displayName?: string; role?: UserRole; capabilities?: Capability[]; windowId?: string | null; password?: string };
    const login = (body.login || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,32}$/.test(login)) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'login: 3-32 ASCII letters, digits, or ._-' } });
    if (ctx.db.prepare('SELECT id FROM users WHERE login = ?').get(login)) return reply.code(409).send({ error: { code: 'LOGIN_TAKEN', message: 'Username is already taken' } });
    const role: UserRole = body.role === 'admin' ? 'admin' : 'operator';
    const password = body.password || '';
    if (password.length < 8) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'Temporary password must be at least 8 characters' } });
    const displayName = (body.displayName || '').trim() || login;
    const id = uuid();
    const now = nowMs();
    ctx.db
      .prepare(
        `INSERT INTO users (id, login, display_name, password_hash, role, capabilities_json, window_id, enabled, must_change_password, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,1,1,?,?)`,
      )
      .run(id, login, displayName, hashPassword(password), role, JSON.stringify(sanitizeCaps(body.capabilities)), body.windowId ?? null, now, now);
    insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'user.create', entityType: 'user', entityId: id, after: { login, role }, requestId: reply.requestId });
    return { id, login, displayName, role, mustChangePassword: true };
  });

  app.patch('/api/admin/users/:id', async (req, reply) => {
    const actor = adminMutation(req, reply);
    if (!actor) return;
    const { id } = req.params as { id: string };
    const target = ctx.db.prepare('SELECT id, role, enabled FROM users WHERE id = ?').get(id) as { id: string; role: UserRole; enabled: number } | undefined;
    if (!target) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'User not found' } });
    const body = (req.body ?? {}) as { displayName?: string; role?: UserRole; capabilities?: Capability[]; windowId?: string | null; enabled?: boolean };
    const newRole = body.role === 'admin' || body.role === 'operator' ? body.role : target.role;
    const newEnabled = body.enabled === undefined ? target.enabled === 1 : body.enabled;
    if ((newRole !== 'admin' || !newEnabled) && target.role === 'admin' && target.enabled === 1) {
      const otherAdmins = (ctx.db.prepare("SELECT COUNT(*) AS c FROM users WHERE role='admin' AND enabled=1 AND id != ?").get(id) as { c: number }).c;
      if (otherAdmins === 0) return reply.code(409).send({ error: { code: 'LAST_ADMIN', message: 'Cannot disable or demote the last active administrator' } });
    }
    const now = nowMs();
    const row = ctx.db.prepare('SELECT display_name, capabilities_json, window_id FROM users WHERE id = ?').get(id) as { display_name: string; capabilities_json: string; window_id: string | null };
    ctx.db
      .prepare('UPDATE users SET display_name=?, role=?, capabilities_json=?, window_id=?, enabled=?, updated_at=? WHERE id=?')
      .run(body.displayName !== undefined ? (body.displayName || '').trim() || row.display_name : row.display_name, newRole, body.capabilities !== undefined ? JSON.stringify(sanitizeCaps(body.capabilities)) : row.capabilities_json, body.windowId !== undefined ? body.windowId : row.window_id, newEnabled ? 1 : 0, now, id);
    if (!newEnabled || newRole !== target.role) {
      const revoked = revokeAllSessions(ctx.db, id);
      ctx.db.prepare('DELETE FROM operator_leases WHERE user_id = ?').run(id);
      for (const _h of revoked) void _h;
      ctx.bus.closeSocketsOfUser(id, 'user_disabled');
    }
    insertAudit(ctx.db, { actorUserId: actor.id, actorKind: 'user', action: 'user.patch', entityType: 'user', entityId: id, before: target, after: { role: newRole, enabled: newEnabled }, requestId: reply.requestId });
    return { ok: true };
  });

  app.post('/api/admin/users/:id/reset-password', async (req, reply) => {
    const actor = adminMutation(req, reply);
    if (!actor) return;
    const { id } = req.params as { id: string };
    if (!ctx.db.prepare('SELECT id FROM users WHERE id = ?').get(id)) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'User not found' } });
    const body = (req.body ?? {}) as { newPassword?: string };
    if ((body.newPassword || '').length < 8) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'Password must be at least 8 characters' } });
    revokeAllSessions(ctx.db, id);
    ctx.bus.closeSocketsOfUser(id, 'password_reset');
    ctx.db.prepare('UPDATE users SET password_hash=?, must_change_password=1, updated_at=? WHERE id=?').run(hashPassword(body.newPassword!), nowMs(), id);
    insertAudit(ctx.db, { actorUserId: actor.id, actorKind: 'user', action: 'user.reset_password', entityType: 'user', entityId: id, requestId: reply.requestId });
    return { ok: true };
  });

  // ---------- Настройки ----------

  app.get('/api/admin/settings', async (req, reply) => {
    if (!adminOnly(req, reply)) return;
    return { settings: getSettings(ctx.db), versions: getSettingsVersions(ctx.db) };
  });

  app.patch('/api/admin/settings', async (req, reply) => {
    const user = adminMutation(req, reply);
    if (!user) return;
    const body = (req.body ?? {}) as { settings?: Record<string, unknown>; versions?: Record<string, number> };
    const current = getSettings(ctx.db);
    const versions = getSettingsVersions(ctx.db);
    if (body.versions) {
      for (const [k, v] of Object.entries(body.versions)) {
        if (versions[k] !== undefined && versions[k] !== v) {
          return reply.code(409).send({ error: { code: 'VERSION_CONFLICT', message: `Setting ${k} was modified by another administrator` } });
        }
      }
    }
    // Changing timezone while tickets are active is disallowed.
    const patch = body.settings ?? {};
    const orgPatch = patch.organization as { timezone?: string } | undefined;
    if (orgPatch?.timezone && orgPatch.timezone !== current.organization.timezone) {
      const active = (ctx.db.prepare("SELECT COUNT(*) AS c FROM tickets WHERE status IN ('waiting','called','serving')").get() as { c: number }).c;
      if (active > 0) return reply.code(409).send({ error: { code: 'ACTIVE_TICKETS', message: 'Timezone can only be changed when the active queue is empty' } });
    }
    let next;
    try {
      next = validateSettingsPatch(current, patch as never);
    } catch (err) {
      return reply.code(400).send({ error: { code: 'VALIDATION', message: err instanceof Error ? err.message : 'Invalid settings payload' } });
    }
    ctx.db.transaction(() => {
      saveSettings(ctx.db, next);
      insertAudit(ctx.db, { actorUserId: user.id, actorKind: 'user', action: 'settings.patch', entityType: 'settings', entityId: 'all', before: current, after: next, requestId: reply.requestId });
    })();
    if (patch.print !== undefined) {
      await ctx.print.setDriver(createDriver(next.print.driver, next.print));
    }
    emit(ctx, 'settings.changed', { keys: Object.keys(patch) });
    return { settings: next, versions: getSettingsVersions(ctx.db), publicPart: publicSettings(next) };
  });

  // ---------- Analytics & Audit ----------

  const statsQuery = (req: { query: Record<string, string | undefined> }) => {
    const where: string[] = ['business_date >= ?', 'business_date <= ?'];
    const today = currentBusinessDate(ctx.db);
    const params: unknown[] = [req.query.from || '0000-00-01', req.query.to || today];
    if (req.query.serviceId) {
      where.push('service_id = ?');
      params.push(req.query.serviceId);
    }
    if (req.query.windowId) {
      where.push('window_id = ?');
      params.push(req.query.windowId);
    }
    return ctx.db
      .prepare(
        `SELECT business_date,
           COUNT(*) AS issued,
           SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) AS done,
           SUM(CASE WHEN status='no_show' THEN 1 ELSE 0 END) AS no_show,
           SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) AS cancelled,
           AVG(CASE WHEN status='done' AND serving_at IS NOT NULL THEN (serving_at - created_at)/1000.0 END) AS avg_wait_sec,
           AVG(CASE WHEN status='done' AND finished_at IS NOT NULL AND serving_at IS NOT NULL THEN (finished_at - serving_at)/1000.0 END) AS avg_service_sec
         FROM tickets WHERE ${where.join(' AND ')} GROUP BY business_date ORDER BY business_date`,
      )
      .all(...params) as {
      business_date: string;
      issued: number;
      done: number;
      no_show: number;
      cancelled: number;
      avg_wait_sec: number | null;
      avg_service_sec: number | null;
    }[];
  };

  app.get('/api/admin/stats', async (req, reply) => {
    if (!adminOnly(req, reply)) return;
    const rows = statsQuery(req as { query: Record<string, string | undefined> });
    return {
      items: rows.map((r) => ({
        date: r.business_date,
        issued: r.issued,
        done: r.done,
        noShow: r.no_show,
        cancelled: r.cancelled,
        noShowRate: r.issued > 0 ? Math.round((r.no_show / r.issued) * 1000) / 10 : 0,
        avgWaitSec: r.avg_wait_sec === null ? null : Math.round(r.avg_wait_sec),
        avgServiceSec: r.avg_service_sec === null ? null : Math.round(r.avg_service_sec),
      })),
    };
  });

  app.get('/api/admin/stats.csv', async (req, reply) => {
    if (!adminOnly(req, reply)) return;
    const rows = statsQuery(req as { query: Record<string, string | undefined> });
    const lines = ['date,issued,done,no_show,cancelled,no_show_rate,avg_wait_sec,avg_service_sec'];
    for (const r of rows) {
      const rate = r.issued > 0 ? (r.no_show / r.issued) * 100 : 0;
      lines.push([r.business_date, r.issued, r.done, r.no_show, r.cancelled, rate.toFixed(1), Math.round(r.avg_wait_sec ?? 0), Math.round(r.avg_service_sec ?? 0)].join(','));
    }
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', 'attachment; filename="stats.csv"');
    return lines.map(csvGuardRow).join('\n');
  });

  app.get('/api/admin/audit', async (req, reply) => {
    if (!adminOnly(req, reply)) return;
    const q = req.query as { action?: string; entityType?: string; from?: string; limit?: string };
    const limit = clampInt(q.limit, 1, 200, 50);
    const where: string[] = ['1=1'];
    const params: unknown[] = [];
    if (q.action) {
      where.push('a.action LIKE ?');
      params.push(`${q.action}%`);
    }
    if (q.entityType) {
      where.push('a.entity_type = ?');
      params.push(q.entityType);
    }
    if (q.from) {
      where.push('a.created_at >= ?');
      params.push(Number(q.from) || nowMs() - 7 * 864e5);
    } else {
      params.push(nowMs() - 7 * 864e5);
      where.push('a.created_at >= ?');
    }
    const rows = ctx.db
      .prepare(
        `SELECT a.*, u.login AS actor_login FROM audit a LEFT JOIN users u ON u.id = a.actor_user_id
         WHERE ${where.join(' AND ')} ORDER BY a.created_at DESC LIMIT ?`,
      )
      .all(...params, limit) as Record<string, unknown>[];
    return {
      items: rows.map((r) => ({
        id: r.id,
        actorLogin: r.actor_login ?? r.actor_kind,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        createdAt: r.created_at,
        beforeJson: r.before_json,
        afterJson: r.after_json,
      })),
    };
  });
}

// ---------- Вспомогательные ----------

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? Math.trunc(v) : Number.parseInt(String(v ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function csvGuardRow(line: string): string {
  // Защита от CSV-инъекций: ячейки, начинающиеся с =+-@, экранируются апострофом.
  return line
    .split(',')
    .map((cell) => (/^[=+\-@]/.test(cell) ? `'${cell}` : cell))
    .join(',');
}

function safeParseArray(json: string): Capability[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x) => x === 'desk.issue' || x === 'desk.priority') : [];
  } catch {
    return [];
  }
}

function sanitizeCaps(caps: unknown): Capability[] {
  if (!Array.isArray(caps)) return [];
  return caps.filter((x): x is Capability => x === 'desk.issue' || x === 'desk.priority');
}

function allServices(ctx: ServerCtx) {
  return (
    ctx.db.prepare('SELECT * FROM services ORDER BY name').all() as {
      id: string;
      name: string;
      prefix: string;
      enabled: number;
      default_duration_sec: number;
      base_priority: number;
      description: string | null;
      version: number;
    }[]
  ).map((s) => ({ id: s.id, name: s.name, prefix: s.prefix, enabled: s.enabled === 1, defaultDurationSec: s.default_duration_sec, basePriority: s.base_priority, description: s.description, version: s.version }));
}

function serviceById(ctx: ServerCtx, id: string) {
  return allServices(ctx).find((s) => s.id === id) ?? null;
}

function allWindows(ctx: ServerCtx) {
  return (
    ctx.db.prepare('SELECT * FROM windows ORDER BY CAST(number AS INTEGER), number').all() as {
      id: string;
      number: string;
      name: string | null;
      enabled: number;
      version: number;
    }[]
  ).map((w) => ({
    id: w.id,
    number: w.number,
    name: w.name,
    enabled: w.enabled === 1,
    serviceIds: (ctx.db.prepare('SELECT service_id FROM window_services WHERE window_id = ?').all(w.id) as { service_id: string }[]).map((r) => r.service_id),
    version: w.version,
  }));
}

function windowById(ctx: ServerCtx, id: string) {
  return allWindows(ctx).find((w) => w.id === id) ?? null;
}

function setWindowServices(ctx: ServerCtx, windowId: string, serviceIds: string[]): void {
  ctx.db.prepare('DELETE FROM window_services WHERE window_id = ?').run(windowId);
  const ins = ctx.db.prepare('INSERT OR IGNORE INTO window_services (window_id, service_id) VALUES (?,?)');
  for (const sid of new Set(serviceIds)) ins.run(windowId, sid);
}