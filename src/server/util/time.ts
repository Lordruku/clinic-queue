// Утилиты времени и идентификаторов.
import crypto from 'node:crypto';

export function nowMs(): number {
  return Date.now();
}

/** Бизнес-дата YYYY-MM-DD в часовом поясе организации. */
export function businessDateInTz(ms: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  } catch {
    return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  }
}

export function uuid(): string {
  return crypto.randomUUID();
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/** Номер талона: префикс + минимум 3 цифры, расширение после 999. */
export function formatTicketNumber(prefix: string, dailyNumber: number): string {
  return `${prefix}-${String(dailyNumber).padStart(3, '0')}`;
}