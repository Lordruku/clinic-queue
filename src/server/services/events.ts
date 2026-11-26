// Журнал событий в SQLite + in-memory broadcaster.
// События пишутся в той же транзакции, что и изменение, публикуются после commit.
import type { WebSocket } from 'ws';
import type { Db } from '../db/connection';
import type { WsEnvelope, WsEventType } from '../../shared/dto';
import { eventVisibleForPanel } from '../../shared/ws-guards';

export interface SocketMeta {
  panel: string | null; // панель после subscribe
  trackingTokenHash: string | null;
  trackedTicketId: string | null; // киоск следит только за своим талоном
  userId: string | null;
  alive: boolean;
}

export type LiveSocket = WebSocket & { __meta?: SocketMeta };

export class EventBus {
  private sockets = new Set<LiveSocket>();

  track(ws: LiveSocket): void {
    ws.__meta = { panel: null, trackingTokenHash: null, trackedTicketId: null, userId: null, alive: true };
    this.sockets.add(ws);
  }

  closeAllSockets(reason = 'Server shutdown'): void {
    for (const ws of this.sockets) {
      try { ws.close(1001, reason); } catch { /* already closed */ }
      // Terminate even when close() throws or the peer never acknowledges it.
      try { ws.terminate(); } catch { /* already closed */ }
    }
    this.sockets.clear();
  }

  untrack(ws: LiveSocket): void {
    this.sockets.delete(ws);
  }

  send(ws: WebSocket, msg: unknown): void {
    if (ws.readyState === ws.OPEN) {
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        /* соединение отваливается, cleanup на close */
      }
    }
  }

  /** Доставка события подписчикам. display/kiosk получают минимум; staff — всё. */
  publish(envelope: WsEnvelope): void {
    for (const ws of this.sockets) {
      const meta = ws.__meta;
      if (!meta || !meta.panel) continue;
      if (!eventVisibleForPanel(envelope.type, meta.panel)) continue;
      // Киоск получает обновления только своего талона.
      if (meta.panel === 'kiosk' && envelope.type === 'ticket.updated') {
        const tid = (envelope.payload as { ticketId?: string }).ticketId;
        if (!meta.trackedTicketId || tid !== meta.trackedTicketId) continue;
      }
      this.send(ws, envelope);
    }
  }

  publishAll(envelopes: WsEnvelope[]): void {
    for (const e of envelopes) this.publish(e);
  }

  socketsOfPanel(panel: string): LiveSocket[] {
    const out: LiveSocket[] = [];
    for (const ws of this.sockets) if (ws.__meta?.panel === panel) out.push(ws);
    return out;
  }

  allSockets(): LiveSocket[] {
    return [...this.sockets];
  }

  closeSocketsOfUser(userId: string, reason: string): void {
    for (const ws of this.sockets) {
      if (ws.__meta?.userId === userId) {
        this.send(ws, { type: 'session.revoked', reason });
        try {
          ws.close(4001, reason);
        } catch {
          /* noop */
        }
      }
    }
  }
}

/** Вставка события внутри текущей транзакции. Возвращает конверт для публикации после commit. */
export function insertEvent(db: Db, type: WsEventType, payload: Record<string, unknown>): WsEnvelope {
  const occurredAt = Date.now();
  const info = db.prepare('INSERT INTO events (type, payload_json, created_at) VALUES (?, ?, ?)').run(type, JSON.stringify(payload), occurredAt);
  const sequence = Number(info.lastInsertRowid);
  return { eventId: sequence, type, occurredAt, revision: sequence, payload };
}

export function insertAudit(db: Db, params: {
  actorUserId: string | null;
  actorKind: string;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  requestId?: string;
}): void {
  db.prepare(
    `INSERT INTO audit (id, actor_user_id, actor_kind, action, entity_type, entity_id, before_json, after_json, request_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    require('node:crypto').randomUUID(),
    params.actorUserId,
    params.actorKind,
    params.action,
    params.entityType,
    params.entityId,
    params.before === undefined ? null : JSON.stringify(params.before),
    params.after === undefined ? null : JSON.stringify(params.after),
    params.requestId ?? null,
    Date.now(),
  );
}

/** Очистка старых событий (24 часа) пакетами; вызывается таймером. */
export function cleanupEvents(db: Db): void {
  const cutoff = Date.now() - 24 * 3600 * 1000;
  db.prepare('DELETE FROM events WHERE sequence IN (SELECT sequence FROM events WHERE created_at < ? LIMIT 5000)').run(cutoff);
}