// Открытие SQLite: WAL, foreign_keys, busy_timeout, synchronous=FULL, одиночный lock процесса.
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../config';

export type Db = Database.Database;

export function acquireLock(lockPath: string): void {
  if (fs.existsSync(lockPath)) {
    const pidText = fs.readFileSync(lockPath, 'utf8').trim();
    const pid = Number(pidText);
    let alive = false;
    if (Number.isSafeInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0);
        alive = true;
      } catch (err) {
        // EPERM is not evidence that the owner is dead.
        if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
        alive = false;
      }
    }
    if (alive) {
      throw new Error(`Another server process already holds the database lock (pid ${pid}, lock ${lockPath})`);
    }
  }
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.writeFileSync(lockPath, String(process.pid));
}

export function releaseLock(lockPath: string): void {
  try {
    const current = fs.readFileSync(lockPath, 'utf8').trim();
    if (current === String(process.pid)) fs.unlinkSync(lockPath);
  } catch {
    /* lock уже снят */
  }
}

export function openDb(config: AppConfig): Db {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const db = new Database(config.dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = FULL');
  return db;
}