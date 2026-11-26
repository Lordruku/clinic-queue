// WebSocket: subscribe по панелям, snapshot + догон по журналу событий, ping/pong.
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import type { LiveSocket } from '../services/events';
import { buildDisplaySnapshot, buildKioskSnapshot, buildStaffSnapshot, lastEventSequence } from './snapshots';
import { loadUser, originAllowed, type ServerCtx } from '../routes/helpers';
import { SESSION_COOKIE } from '../security/sessions';
import { sha256 } from '../util/time';
import { eventVisibleForPanel, type WsEnvelope } from '../../shared/ws-guards';
import type { Panel } from '../../shared/dto';

const PANELS = new Set<Panel>(['kiosk', 'operator', 'display', 'admin', 'desk']);

export function registerWsRoute(app: FastifyInstance, ctx: ServerCtx): void {
  app.get('/ws', { websocket: true }, (socket: WebSocket, req) => {
    const live = socket as LiveSocket;
    ctx.bus.track(live);
    const meta = live.__meta!;

    let subscribed = false;
    const closeTimer = setTimeout(() => {
      if (!subscribed) {
        try {
          socket.close(4000, 'subscribe timeout');
        } catch {
          /* noop */
        }
      }
    }, 5000);

    socket.on('pong', () => {
      meta.alive = true;
    });

    socket.on('message', (data: Buffer) => {
      meta.alive = true;
      try {
        if (data.length > 16 * 1024) return;
        const msg = JSON.parse(data.toString('utf8')) as { type?: string; panel?: string; lastEventId?: number; trackingToken?: string; ticketId?: string };
        if (msg.type === 'ping') {
          ctx.bus.send(socket, { type: 'pong', timestamp: Date.now() });
          return;
        }
        if (msg.type === 'pong') {
          return;
        }
        if (msg.type !== 'subscribe' || !msg.panel || !PANELS.has(msg.panel as Panel)) return;
        const panel = msg.panel as Panel;

        // Origin same-origin проверка
        if (!originAllowed(req.headers.origin, req.headers.host, req.headers['x-forwarded-host'] as string | undefined)) {
          socket.close(4001, 'bad origin');
          return;
        }

        const user = loadUser(ctx.db, req.cookies?.[SESSION_COOKIE]);
        if ((panel === 'operator' || panel === 'admin') && !user) {
          socket.close(4001, 'auth required');
          return;
        }
        if (panel === 'admin' && user?.role !== 'admin') {
          socket.close(4001, 'admin required');
          return;
        }

        subscribed = true;
        clearTimeout(closeTimer);
        meta.panel = panel;
        meta.userId = user?.id ?? null;
        if (msg.trackingToken && msg.ticketId) {
          meta.trackingTokenHash = sha256(msg.trackingToken);
          meta.trackedTicketId = msg.ticketId;
        }

        // 1) события буферизуются: сначала snapshot, затем журнал новее revision.
        let snapshot: unknown;
        switch (panel) {
          case 'kiosk':
          case 'desk':
            snapshot = buildKioskSnapshot(ctx, msg.ticketId, msg.trackingToken);
            break;
          case 'display':
            snapshot = buildDisplaySnapshot(ctx);
            break;
          default:
            snapshot = buildStaffSnapshot(ctx, user);
        }
        const revision = lastEventSequence(ctx);
        ctx.bus.send(socket, { type: 'state.snapshot', revision, payload: snapshot });
        ctx.bus.send(socket, { type: 'heartbeat', timestamp: Date.now() });

        // 2) догон событий после lastEventId
        const lastEventId = Number(msg.lastEventId ?? revision);
        if (Number.isFinite(lastEventId) && lastEventId < revision) {
          const oldest = ctx.db.prepare('SELECT MIN(sequence) AS m FROM events').get() as { m: number | null };
          if (oldest.m !== null && lastEventId + 1 < oldest.m) {
            ctx.bus.send(socket, { type: 'resync.required', payload: { reason: 'history_expired', revision } });
          } else {
            const rows = ctx.db
              .prepare('SELECT sequence, type, payload_json, created_at FROM events WHERE sequence > ? ORDER BY sequence LIMIT 500')
              .all(lastEventId) as { sequence: number; type: string; payload_json: string; created_at: number }[];
            for (const r of rows) {
              const envelope: WsEnvelope = {
                eventId: r.sequence,
                type: r.type as WsEnvelope['type'],
                occurredAt: r.created_at,
                revision: r.sequence,
                payload: JSON.parse(r.payload_json),
              };
              if (!eventVisibleForPanel(envelope.type, panel)) continue;
              if (panel === 'kiosk' && envelope.type === 'ticket.updated' && (envelope.payload as { ticketId?: string }).ticketId !== meta.trackedTicketId) continue;
              ctx.bus.send(socket, envelope);
            }
          }
        }
      } catch {
        /* некорректное сообщение игнорируется */
      }
    });

    socket.on('close', () => {
      clearTimeout(closeTimer);
      ctx.bus.untrack(live);
    });
    socket.on('error', () => ctx.bus.untrack(live));
  });

  // ping каждые 15 секунд; мёртвые закрываются, живым шлём ws.ping() + heartbeat JSON
  const pingTimer = setInterval(() => {
    const now = Date.now();
    for (const ws of ctx.bus.allSockets()) {
      const meta = ws.__meta;
      if (!meta) continue;
      if (!meta.alive) {
        try {
          ws.terminate();
        } catch {
          /* noop */
        }
        ctx.bus.untrack(ws);
        continue;
      }
      meta.alive = false;
      try {
        ws.ping();
        ctx.bus.send(ws, { type: 'heartbeat', timestamp: now });
      } catch {
        /* noop */
      }
    }
  }, 15_000);
  pingTimer.unref?.();
  app.addHook('onClose', async () => { clearInterval(pingTimer); });
}
