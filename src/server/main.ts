// Точка входа: lock, миграции, сид, таймеры, запуск HTTP, graceful shutdown.
import path from 'node:path';
import fs from 'node:fs';
import { getSettings } from './services/settings';
import { loadConfig } from './config';
import { acquireLock, openDb, releaseLock } from './db/connection';
import { runMigrations, seed } from './db/init';
import { EventBus, cleanupEvents } from './services/events';
import { expireNoShows } from './services/queue';
import { PrintService } from './printing/print-service';
import { createDriver } from './printing/drivers/mock-driver';
import { buildApp } from './app';
import { cleanupSessions } from './security/sessions';
import { cleanupIdempotency } from './routes/helpers';

async function main(): Promise<void> {
  const config = loadConfig();
  acquireLock(config.lockPath);
  let lockReleased = false;
  const release = () => {
    if (!lockReleased) {
      lockReleased = true;
      releaseLock(config.lockPath);
    }
  };

  process.on('exit', release);
  const db = openDb(config);
  runMigrations(db);
  const creds = seed(db, config);

  const bus = new EventBus();
  const print = new PrintService(db, createDriver(getSettings(db).print.driver, getSettings(db).print), bus);
  print.start();

  const app = await buildApp({ config, db, bus, print, webRoot: path.resolve(__dirname, '../web') });

  // Таймеры доменной логики.
  const noShowTimer = setInterval(() => {
    try {
      const envelopes = expireNoShows(db);
      bus.publishAll(envelopes);
    } catch (err) {
      console.error('no-show timer', err);
    }
  }, 1000);
  const cleanupTimer = setInterval(() => {
    try {
      cleanupEvents(db);
      cleanupSessions(db);
      cleanupIdempotency(db);
    } catch (err) {
      console.error('cleanup timer', err);
    }
  }, 3600_000);

  await app.listen({ port: config.port, host: config.host });

  const port = config.port;
  console.log('');
  console.log(`ClinicQueue server listening on http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${port}`);
  console.log('  Panels: /kiosk  /operator  /display  /admin  /desk');
  if (creds) {
    console.log('');
    console.log('=== FIRST RUN: local demo accounts created ===');
    console.log(`  admin / ${creds.adminPassword ?? '(from BOOTSTRAP_ADMIN_PASSWORD)'}`);
    console.log(`  operator1 / ${creds.operatorPassword}`);
    console.log(`  operator2 / ${creds.operatorPassword}`);
    console.log(`  desk1 / ${creds.deskPassword}  (reception desk: desk.issue, desk.priority)`);
    console.log('  Change these demo passwords before any production deployment. Demo catalog and windows 1-2 seeded.');
    console.log('==============================================');
  }
  console.log('');

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`Received ${signal}, shutting down...`);
    if (stopTimer) clearInterval(stopTimer);
    clearInterval(noShowTimer);
    clearInterval(cleanupTimer);
    const finish = (code: number) => {
      try { db.close(); } catch (err) { console.error('Failed to close database:', err); code = 1; }
      release();
      process.exit(code);
    };
    const forceExitTimer = setTimeout(() => {
      console.error('Shutdown exceeded 2500 ms; forcing exit.');
      finish(1);
    }, 2500);
    forceExitTimer.unref();
    bus.closeAllSockets();
    let exitCode = 0;
    try {
      // Start closing the listener before destroying HTTP connections.
      const closed = app.close();
      app.server.closeAllConnections();
      app.server.closeIdleConnections();
      const results = await Promise.allSettled([closed, print.stop()]);
      for (const result of results) {
        if (result.status === 'rejected') {
          exitCode = 1;
          console.error('Error while stopping server:', result.reason);
        }
      }
    } catch (err) {
      exitCode = 1;
      console.error('Error while stopping server:', err);
    } finally {
      clearTimeout(forceExitTimer);
      finish(exitCode);
    }
  };
  // Local stop-file trigger allows Windows wrapper scripts to request graceful shutdown.
  const stopFile = process.env.QUEUE_STOP_FILE;
  const stopTimer = stopFile ? setInterval(() => {
    if (fs.existsSync(stopFile)) {
      fs.unlinkSync(stopFile);
      void shutdown('Windows stop request');
    }
  }, 500) : null;
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Startup failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});