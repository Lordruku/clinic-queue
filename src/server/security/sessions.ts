// Серверные сессии: токен в HttpOnly cookie, в БД — SHA-256 хеш токена и CSRF-токен.
// CSRF нужен для мутаций: SameSite=Lax + обязательный заголовок X-CSRF-Token.
import type { Db } from '../db/connection';
import { nowMs, randomToken, sha256 } from '../util/time';

export const SESSION_COOKIE = 'qsid';

export interface SessionInfo {
  tokenHash: string;
  userId: string;
  csrfToken: string;
  expiresAt: number;
}

export function createSession(db: Db, userId: string, ttlMs: number): { token: string; csrfToken: string } {
  const token = randomToken(32);
  const csrfToken = randomToken(16);
  const now = nowMs();
  db.prepare('INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at, last_seen_at, created_at) VALUES (?,?,?,?,?,?)').run(
    sha256(token),
    userId,
    csrfToken,
    now + ttlMs,
    now,
    now,
  );
  return { token, csrfToken };
}

export function getSession(db: Db, token: string | undefined): SessionInfo | null {
  if (!token) return null;
  const tokenHash = sha256(token);
  const row = db
    .prepare('SELECT token_hash, user_id, csrf_token, expires_at, last_seen_at FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as { token_hash: string; user_id: string; csrf_token: string; expires_at: number; last_seen_at: number } | undefined;
  if (!row) return null;
  const now = nowMs();
  if (row.expires_at < now) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  if (now - row.last_seen_at > 60_000) {
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(now, tokenHash);
  }
  return { tokenHash: row.token_hash, userId: row.user_id, csrfToken: row.csrf_token, expiresAt: row.expires_at };
}

export function revokeSession(db: Db, tokenHash: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

/** Отзывает все сессии пользователя, кроме указанной. Возвращает хеши отозванных. */
export function revokeOtherSessions(db: Db, userId: string, exceptTokenHash: string | null): string[] {
  const rows = db.prepare('SELECT token_hash FROM sessions WHERE user_id = ? AND token_hash != ?').all(userId, exceptTokenHash ?? '') as { token_hash: string }[];
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, exceptTokenHash ?? '');
  return rows.map((r) => r.token_hash);
}

export function revokeAllSessions(db: Db, userId: string): string[] {
  const rows = db.prepare('SELECT token_hash FROM sessions WHERE user_id = ?').all(userId) as { token_hash: string }[];
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  return rows.map((r) => r.token_hash);
}

export function cleanupSessions(db: Db): void {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowMs());
}