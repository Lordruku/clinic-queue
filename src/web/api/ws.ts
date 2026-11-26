// WebSocket-клиент с автопереподключением, backoff+jitter, дедупликацией по eventId.
import type { Panel, WsEnvelope } from '@shared/dto';

export interface WsHandlers {
  onSnapshot: (revision: number, payload: unknown) => void;
  onEvent: (envelope: WsEnvelope) => void;
  onStatus: (connected: boolean) => void;
  onHeartbeat?: () => void;
  /** Опционально: доп. поля subscribe (trackingToken/ticketId). */
  extra?: () => Record<string, unknown>;
}

export class PanelSocket {
  private ws: WebSocket | null = null;
  private closed = false;
  private attempt = 0;
  private lastEventId = 0;
  private timer: number | null = null;
  private known = new Set<number>();

  constructor(private panel: Panel, private handlers: WsHandlers) {}

  connect(): void {
    this.closed = false;
    this.open();
  }

  private url(): string {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${location.host}/ws`;
  }

  private open(): void {
    if (this.closed) return;
    try {
      this.ws = new WebSocket(this.url());
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws.onopen = () => {
      this.attempt = 0;
      this.handlers.onStatus(true);
      this.subscribe();
    };
    this.ws.onmessage = (ev) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.type === 'heartbeat' || msg.type === 'pong') {
        this.handlers.onHeartbeat?.();
        return;
      }
      if (msg.type === 'state.snapshot') {
        const rev = Number(msg.revision ?? 0);
        if (Number.isFinite(rev) && rev > this.lastEventId) this.lastEventId = rev;
        this.handlers.onSnapshot(rev, msg.payload);
        return;
      }
      if (msg.type === 'resync.required') {
        // Сервер уже прислал актуальный state.snapshot: журнал событий старше его ревизии не нужен.
        // Повторный subscribe здесь давал бесконечный цикл (subscribe → resync.required → subscribe).
        const raw = msg as { revision?: unknown; payload?: { revision?: unknown } };
        const rev = Number(raw.payload?.revision ?? raw.revision);
        this.lastEventId = Number.isFinite(rev) && rev > 0 ? rev : this.lastEventId;
        return;
      }
      if (msg.type === 'session.revoked') {
        this.handlers.onStatus(false);
        window.dispatchEvent(new CustomEvent('session-revoked'));
        return;
      }
      const env = msg as unknown as WsEnvelope;
      if (typeof env.eventId === 'number') {
        if (this.known.has(env.eventId)) return;
        this.known.add(env.eventId);
        if (env.eventId > this.lastEventId) this.lastEventId = env.eventId;
        if (this.known.size > 5000) this.known = new Set([...this.known].slice(-3000));
      }
      this.handlers.onEvent(env);
    };
    this.ws.onclose = () => {
      this.handlers.onStatus(false);
      this.scheduleReconnect();
    };
    this.ws.onerror = () => {
      this.ws?.close();
    };
  }

  private subscribe(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const msg: Record<string, unknown> = { type: 'subscribe', panel: this.panel, lastEventId: this.lastEventId };
    if (this.handlers.extra) Object.assign(msg, this.handlers.extra());
    this.ws.send(JSON.stringify(msg));
  }

  /** Повторная подписка с новыми extra (например, новый tracking token). */
  resubscribe(): void {
    this.subscribe();
  }

  ping(): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'ping' }));
      } catch {
        /* noop */
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    const delays = [1000, 2000, 4000, 8000, 15000, 30000];
    const base = delays[Math.min(this.attempt, delays.length - 1)];
    const jitter = base * (0.8 + Math.random() * 0.4);
    this.attempt += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.open(), jitter);
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    try {
      this.ws?.close();
    } catch {
      /* noop */
    }
  }
}
