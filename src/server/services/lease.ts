// Lease рабочего места: одно окно занимает одна активная сессия оператора.
import type { Db } from '../db/connection';
import { conflict, notFound } from '../services/catalog';
import { insertAudit } from '../services/events';
import { nowMs } from '../util/time';

export interface LeaseHolder {
  userId: string;
  displayName: string;
  expiresAt: number;
  sessionHash: string;
}

export function getLease(db: Db, windowId: string): LeaseHolder | null {
  const row = db
    .prepare(
      `SELECT l.user_id, l.session_hash, l.expires_at, u.display_name FROM operator_leases l
       JOIN users u ON u.id = l.user_id WHERE l.window_id = ? AND l.expires_at > ?`,
    )
    .get(windowId, nowMs()) as { user_id: string; session_hash: string; expires_at: number; display_name: string } | undefined;
  if (!row) return null;
  return { userId: row.user_id, displayName: row.display_name, expiresAt: row.expires_at, sessionHash: row.session_hash };
}

export function claimWindow(db: Db, windowId: string, userId: string, isAdmin: boolean, sessionHash: string, requestId?: string): LeaseHolder {
  const win = db.prepare('SELECT id, enabled, number FROM windows WHERE id = ?').get(windowId) as { id: string; enabled: number; number: string } | undefined;
  if (!win) throw notFound('Window not found');
  if (win.enabled !== 1) throw conflict('Window is disabled', 'WINDOW_DISABLED');
  if (!isAdmin) {
    const assigned = db.prepare('SELECT id FROM users WHERE id = ? AND window_id = ?').get(userId, windowId);
    if (!assigned) throw conflict('Operators can only claim their assigned window', 'NOT_ASSIGNED');
  }
  const now = nowMs();
  const existing = getLease(db, windowId);
  if (existing && existing.userId !== userId) {
    if (!isAdmin) throw conflict(`Window ${win.number} is occupied by ${existing.displayName}`, 'WINDOW_TAKEN');
    insertAudit(db, { actorUserId: userId, actorKind: 'user', action: 'window.force_claim', entityType: 'window', entityId: windowId, before: { holder: existing.userId }, requestId });
  }
  db.prepare(
    `INSERT INTO operator_leases (window_id, user_id, session_hash, expires_at) VALUES (?,?,?,?)
     ON CONFLICT(window_id) DO UPDATE SET user_id=excluded.user_id, session_hash=excluded.session_hash, expires_at=excluded.expires_at`,
  ).run(windowId, userId, sessionHash, now + 60_000);
  const name = (db.prepare('SELECT display_name FROM users WHERE id = ?').get(userId) as { display_name: string }).display_name;
  return { userId, displayName: name, expiresAt: now + 60_000, sessionHash };
}

export function heartbeatWindow(db: Db, windowId: string, userId: string, sessionHash: string): LeaseHolder {
  const now = nowMs();
  const lease = db.prepare('SELECT user_id, session_hash, expires_at FROM operator_leases WHERE window_id = ?').get(windowId) as
    | { user_id: string; session_hash: string; expires_at: number }
    | undefined;
  if (!lease || lease.expires_at < now) throw conflict('Window lease expired; claim the window again', 'NO_LEASE');
  if (lease.user_id !== userId || lease.session_hash !== sessionHash) throw conflict('Window lease belongs to another session', 'WINDOW_TAKEN');
  db.prepare('UPDATE operator_leases SET expires_at = ? WHERE window_id = ?').run(now + 60_000, windowId);
  const name = (db.prepare('SELECT display_name FROM users WHERE id = ?').get(userId) as { display_name: string }).display_name;
  return { userId, displayName: name, expiresAt: now + 60_000, sessionHash };
}

export function releaseWindow(db: Db, windowId: string, userId: string, isAdmin: boolean): void {
  const lease = db.prepare('SELECT user_id FROM operator_leases WHERE window_id = ?').get(windowId) as { user_id: string } | undefined;
  if (!lease) return;
  if (lease.user_id !== userId && !isAdmin) throw conflict('Cannot release another operator\'s window', 'WINDOW_TAKEN');
  db.prepare('DELETE FROM operator_leases WHERE window_id = ?').run(windowId);
}

export function releaseLeasesBySession(db: Db, sessionHash: string): string[] {
  const rows = db.prepare('SELECT window_id FROM operator_leases WHERE session_hash = ?').all(sessionHash) as { window_id: string }[];
  db.prepare('DELETE FROM operator_leases WHERE session_hash = ?').run(sessionHash);
  return rows.map((r) => r.window_id);
}