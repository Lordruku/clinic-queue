// Environment configuration with validated defaults.
import path from 'node:path';

export type PrintDriverKind = 'mock' | 'system' | 'escpos';

export interface AppConfig {
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  lockPath: string;
  bootstrapAdminPassword: string | null;
  printDriver: PrintDriverKind;
  trustProxy: boolean;
  sessionTtlMs: number;
  leaseTtlMs: number;
}

function parsePrintDriver(raw: string | undefined): PrintDriverKind {
  const val = (raw || '').trim().toLowerCase();
  if (val === 'system' || val === 'escpos' || val === 'mock') return val;
  return 'mock';
}

export function loadConfig(): AppConfig {
  const dataDir = path.resolve(process.env.DATA_DIR || './data');
  const trustProxyRaw = (process.env.TRUST_PROXY || '').trim().toLowerCase();
  return {
    port: Number.parseInt(process.env.PORT || '3000', 10),
    host: process.env.HOST || '0.0.0.0',
    dataDir,
    dbPath: path.join(dataDir, 'queue.sqlite'),
    lockPath: path.join(dataDir, 'server.lock'),
    bootstrapAdminPassword: process.env.BOOTSTRAP_ADMIN_PASSWORD || null,
    printDriver: parsePrintDriver(process.env.PRINT_DRIVER),
    trustProxy: trustProxyRaw === '1' || trustProxyRaw === 'true',
    sessionTtlMs: 12 * 3600 * 1000,
    leaseTtlMs: 60 * 1000,
  };
}