// Migrations and initial bootstrap: default settings, admin/operator/desk demo accounts, and service catalog.
import type { Db } from './connection';
import { MIGRATION_002 } from './migrations/002_service_priority';
import { setupDemoCatalog } from './demo-catalog';
import { MIGRATION_001 } from './migrations/001_initial';
import { defaultSettings, saveSettings } from '../services/settings';
import { hashPassword } from '../security/passwords';
import { nowMs, uuid } from '../util/time';
import type { AppConfig } from '../config';

const MIGRATIONS: { version: number; sql: string }[] = [
  { version: 1, sql: MIGRATION_001 },
  { version: 2, sql: MIGRATION_002 },
];

export function runMigrations(db: Db): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
  const applied = new Set((db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) => r.version));
  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(m.version, nowMs());
    })();
    console.log(`migration ${m.version} applied`);
  }
}

export interface BootstrapCredentials {
  adminLogin: string;
  adminPassword: string | null; // null = loaded from env
  operatorLogin: string;
  operatorPassword: string;
  deskPassword: string;
}

export function seed(db: Db, config: AppConfig): BootstrapCredentials | null {
  let created: BootstrapCredentials | null = null;
  db.transaction(() => {
    if ((db.prepare('SELECT COUNT(*) AS c FROM settings').get() as { c: number }).c === 0) {
      const initial = defaultSettings();
      initial.print.driver = config.printDriver;
      saveSettings(db, initial);
    }
    const usersCount = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c;
    if (usersCount > 0) return;

    // --- Demo Windows & Service Catalog (editable in Admin panel) ---
    const now = nowMs();
    const win1 = uuid();
    const win2 = uuid();
    const insWindow = db.prepare('INSERT INTO windows (id, number, name, enabled, version, created_at, updated_at) VALUES (?,?,?,1,1,?,?)');
    insWindow.run(win1, '1', 'General Intake', now, now);
    insWindow.run(win2, '2', 'Express & Certificates', now, now);
    setupDemoCatalog(db);

    // Default TV Display slots: Windows 1 and 2
    const bag = defaultSettings();
    bag.print.driver = config.printDriver;
    bag.display.windowIds = [win1, win2];
    saveSettings(db, bag);

    // --- Local-only Demo Accounts (change before production deployment) ---
    const adminPassword = config.bootstrapAdminPassword || 'admin123';
    const operatorPassword = 'operator123';
    const deskPassword = 'desk123';
    const insUser = db.prepare(
      `INSERT INTO users (id, login, display_name, password_hash, role, capabilities_json, window_id, enabled, must_change_password, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,1,?,?,?)`,
    );
    insUser.run(uuid(), 'admin', 'Administrator', hashPassword(adminPassword), 'admin', '[]', null, 0, now, now);
    insUser.run(uuid(), 'operator1', 'Window 1 Operator', hashPassword(operatorPassword), 'operator', '[]', win1, 0, now, now);
    insUser.run(uuid(), 'operator2', 'Window 2 Operator', hashPassword(operatorPassword), 'operator', '[]', win2, 0, now, now);
    insUser.run(uuid(), 'desk1', 'Reception Desk', hashPassword(deskPassword), 'operator', '["desk.issue","desk.priority"]', null, 0, now, now);

    created = {
      adminLogin: 'admin',
      adminPassword: config.bootstrapAdminPassword ? null : adminPassword,
      operatorLogin: 'operator1',
      operatorPassword,
      deskPassword,
    };
  })();
  return created;
}
