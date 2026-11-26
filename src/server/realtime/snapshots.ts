// Снапшоты панелей для первичной выдачи по WebSocket и REST.
import { effectiveTree } from '../services/catalog';
import { currentBusinessDate, displaySnapshot, ticketStatusForTracking, workingTickets } from '../services/queue';
import { getLease } from '../services/lease';
import { getSettings, publicSettings } from '../services/settings';
import type { AuthedUser, ServerCtx } from '../routes/helpers';
import { userDto } from '../routes/helpers';

export function lastEventSequence(ctx: ServerCtx): number {
  const row = ctx.db.prepare('SELECT MAX(sequence) AS s FROM events').get() as { s: number | null };
  return row.s ?? 0;
}

export function servicesList(ctx: ServerCtx) {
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

export function windowsState(ctx: ServerCtx, viewer?: AuthedUser | null) {
  const businessDate = currentBusinessDate(ctx.db);
  const queue = workingTickets(ctx.db, businessDate);
  const active = new Map(queue.filter((t) => t.windowId && t.status !== 'waiting').map((t) => [t.windowId as string, t]));
  const windows = ctx.db.prepare('SELECT * FROM windows ORDER BY CAST(number AS INTEGER), number').all() as {
    id: string;
    number: string;
    name: string | null;
    enabled: number;
    version: number;
  }[];
  return {
    businessDate,
    queue,
    windows: windows.map((w) => {
      const lease = getLease(ctx.db, w.id);
      return {
        window: {
          id: w.id,
          number: w.number,
          name: w.name,
          enabled: w.enabled === 1,
          serviceIds: (ctx.db.prepare('SELECT service_id FROM window_services WHERE window_id = ?').all(w.id) as { service_id: string }[]).map((r) => r.service_id),
          version: w.version,
        },
        activeTicket: active.get(w.id) ?? null,
        leaseOwner: lease
          ? {
              userId: lease.userId,
              displayName: lease.displayName,
              sessionIdHint: lease.userId.slice(0, 8),
              expiresAt: lease.expiresAt,
              isMine: viewer ? lease.userId === viewer.id : false,
              isMySession: viewer ? lease.sessionHash === viewer.sessionHash : false,
            }
          : null,
      };
    }),
  };
}

export function buildStaffSnapshot(ctx: ServerCtx, user: AuthedUser | null) {
  const settings = getSettings(ctx.db);
  const state = windowsState(ctx, user);
  return {
    revision: lastEventSequence(ctx),
    businessDate: state.businessDate,
    me: user ? userDto(user) : null,
    windows: state.windows,
    queue: state.queue,
    settings: publicSettings(settings),
    services: servicesList(ctx),
  };
}

export function buildKioskSnapshot(ctx: ServerCtx, ticketId?: string, trackingToken?: string) {
  const settings = getSettings(ctx.db);
  const payload: Record<string, unknown> = {
    revision: lastEventSequence(ctx),
    tree: effectiveTree(ctx.db),
    settings: publicSettings(settings),
  };
  if (ticketId && trackingToken) {
    const ticket = ticketStatusForTracking(ctx.db, ticketId, trackingToken);
    if (ticket) payload.ownTicket = ticket;
  }
  return payload;
}

export function buildDisplaySnapshot(ctx: ServerCtx) {
  const snap = displaySnapshot(ctx.db);
  return { ...snap, revision: lastEventSequence(ctx) };
}