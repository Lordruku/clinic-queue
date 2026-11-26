// Settings: allowlisted keys, defaults, optimistic versioning, and strict validation.
import type { Db } from '../db/connection';
import type { DisplayStyle, PrintSettings, PublicSettings } from '../../shared/dto';

export const DISPLAY_STYLES: readonly DisplayStyle[] = ['classic', 'arrow', 'arrow_refined', 'shared', 'split', 'columns', 'flow'] as const;

export interface SettingsBag {
  organization: { name: string; timezone: string; faviconUrl?: string };
  kiosk: { title: string; inactivitySec: number; ticketScreenSec: number; confirmationEnabled: boolean; autoPrint: boolean; printMethod: 'browser' | 'server' | 'both' };
  queue: { noShowSec: number; recallLimit: number; recallCooldownSec: number };
  display: { windowIds: string[]; waitingLimit: number; locale: string; style: DisplayStyle; styleSwitcher: boolean };
  audio: { mode: 'chime_then_speech' | 'chime' | 'speech' | 'off'; volume: number };
  print: PrintSettings;
}

export const SETTINGS_KEYS: (keyof SettingsBag)[] = ['organization', 'kiosk', 'queue', 'display', 'audio', 'print'];

export function defaultSettings(): SettingsBag {
  return {
    organization: { name: 'ClinicQueue — Demo Medical Center', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' },
    kiosk: { title: 'Please select your reason for visit', inactivitySec: 30, ticketScreenSec: 6, confirmationEnabled: true, autoPrint: true, printMethod: 'server' },
    queue: { noShowSec: 90, recallLimit: 3, recallCooldownSec: 10 },
    display: { windowIds: [], waitingLimit: 30, locale: 'en-US', style: 'flow', styleSwitcher: true },
    audio: { mode: 'chime_then_speech', volume: 0.8 },
    print: {
      ticketDesign: 'compact',
      enabled: true,
      driver: 'mock',
      paperWidth: '80mm',
      headerText: '',
      subHeaderText: '',
      customText: '',
      showService: true,
      showReason: true,
      showDateTime: true,
      showPosition: true,
      showEta: true,
      footer: 'Please retain your ticket until called',
    },
  };
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? Math.trunc(v) : Number.parseInt(String(v ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function str(v: unknown, fallback: string, maxLen = 200): string {
  if (typeof v !== 'string') return fallback;
  const t = v.trim();
  return t.length > 0 && t.length <= maxLen ? t : fallback;
}

export function validateSettingsPatch(current: SettingsBag, patch: Partial<Record<keyof SettingsBag, unknown>>): SettingsBag {
  const next: SettingsBag = JSON.parse(JSON.stringify(current));
  for (const key of SETTINGS_KEYS) {
    const raw = patch[key];
    if (raw === undefined) continue;
    if (typeof raw !== 'object' || raw === null) throw new Error(`settings.${key}: object expected`);
    const r = raw as Record<string, unknown>;
    if (key === 'organization') {
      if (r.faviconUrl !== undefined) {
        if (typeof r.faviconUrl !== 'string' || !/^(?:\/api\/public\/favicon(?:\?v=[\w-]+)?|https?:\/\/[^\s]+)$/.test(r.faviconUrl)) throw new Error('Invalid faviconUrl');
        next.organization.faviconUrl = r.faviconUrl;
      }
      next.organization.name = str(r.name, next.organization.name);
      if (typeof r.timezone === 'string') {
        try {
          new Intl.DateTimeFormat('en', { timeZone: r.timezone });
          next.organization.timezone = r.timezone;
        } catch {
          throw new Error('settings.organization.timezone: unknown timezone');
        }
      }
    } else if (key === 'kiosk') {
      next.kiosk.title = str(r.title, next.kiosk.title);
      next.kiosk.inactivitySec = clampInt(r.inactivitySec, 5, 600, next.kiosk.inactivitySec);
      next.kiosk.ticketScreenSec = clampInt(r.ticketScreenSec, 5, 300, next.kiosk.ticketScreenSec);
      if (typeof r.confirmationEnabled === 'boolean') next.kiosk.confirmationEnabled = r.confirmationEnabled;
      if (r.autoPrint !== undefined) {
        if (typeof r.autoPrint !== 'boolean') throw new Error('settings.kiosk.autoPrint: boolean expected');
        next.kiosk.autoPrint = r.autoPrint;
      }
      if (r.printMethod !== undefined) {
        if (!['browser', 'server', 'both'].includes(String(r.printMethod))) throw new Error('settings.kiosk.printMethod: unknown method');
        next.kiosk.printMethod = r.printMethod as SettingsBag['kiosk']['printMethod'];
      }
    } else if (key === 'queue') {
      next.queue.noShowSec = clampInt(r.noShowSec, 15, 3600, next.queue.noShowSec);
      next.queue.recallLimit = clampInt(r.recallLimit, 1, 10, next.queue.recallLimit);
      next.queue.recallCooldownSec = clampInt(r.recallCooldownSec, 0, 300, next.queue.recallCooldownSec);
    } else if (key === 'display') {
      if (Array.isArray(r.windowIds) && r.windowIds.every((x) => typeof x === 'string')) {
        next.display.windowIds = r.windowIds.slice(0, 2).map(String);
      }
      next.display.waitingLimit = clampInt(r.waitingLimit, 0, 50, next.display.waitingLimit);
      next.display.locale = str(r.locale, next.display.locale, 20);
      if (typeof r.style === 'string' && (DISPLAY_STYLES as readonly string[]).includes(r.style)) {
        next.display.style = r.style as DisplayStyle;
      }
      if (typeof r.styleSwitcher === 'boolean') next.display.styleSwitcher = r.styleSwitcher;
    } else if (key === 'audio') {
      if (r.mode === 'chime_then_speech' || r.mode === 'chime' || r.mode === 'speech' || r.mode === 'off') next.audio.mode = r.mode;
      const vol = typeof r.volume === 'number' ? r.volume : Number.parseFloat(String(r.volume));
      if (Number.isFinite(vol)) next.audio.volume = Math.min(1, Math.max(0, vol));
    } else if (key === 'print') {
      if (typeof r.enabled === 'boolean') next.print.enabled = r.enabled;
      for (const field of ['headerText', 'subHeaderText', 'footer', 'customText'] as const) {
        if (r[field] === undefined) continue;
        if (typeof r[field] !== 'string' || r[field].trim().length > 300) throw new Error(`settings.print.${field}: string up to 300 chars expected`);
        next.print[field] = r[field].trim();
      }
      for (const field of ['showService', 'showReason', 'showDateTime', 'showPosition', 'showEta'] as const) {
        if (r[field] === undefined) continue;
        if (typeof r[field] !== 'boolean') throw new Error(`settings.print.${field}: boolean expected`);
        next.print[field] = r[field];
      }
      for (const [field, values] of [['ticketDesign', ['standard', 'compact', 'ultra']], ['driver', ['mock', 'escpos', 'system']], ['paperWidth', ['80mm', '58mm']]] as const) {
        if (r[field] !== undefined) {
          if (!(values as readonly unknown[]).includes(r[field])) throw new Error(`settings.print.${field}: invalid value`);
          Object.assign(next.print, { [field]: r[field] });
        }
      }
      for (const field of ['devicePath', 'networkHost'] as const) {
        if (r[field] !== undefined) {
          if (typeof r[field] !== 'string' || (r[field] as string).length > 256 || /[\x00-\x1f]/.test(r[field] as string)) throw new Error(`settings.print.${field}: invalid value`);
          next.print[field] = (r[field] as string).trim() || undefined;
        }
      }
      if (r.networkPort !== undefined) {
        if (!Number.isInteger(r.networkPort) || Number(r.networkPort) < 1 || Number(r.networkPort) > 65535) throw new Error('settings.print.networkPort: port 1–65535 expected');
        next.print.networkPort = r.networkPort as number;
      }
    }
  }
  return next;
}

export function getSettings(db: Db): SettingsBag {
  const rows = db.prepare('SELECT key, value_json FROM settings').all() as { key: string; value_json: string }[];
  const bag = defaultSettings();
  for (const row of rows) {
    const key = row.key as keyof SettingsBag;
    if (!SETTINGS_KEYS.includes(key)) continue;
    try {
      const parsed = JSON.parse(row.value_json);
      ((bag as unknown as Record<string, object>)[key]) = { ...(bag as unknown as Record<string, object>)[key], ...parsed };
    } catch {
      /* keep defaults */
    }
  }
  return bag;
}

export function getSettingsVersions(db: Db): Record<string, number> {
  const rows = db.prepare('SELECT key, version FROM settings').all() as { key: string; version: number }[];
  const out: Record<string, number> = {};
  for (const r of rows) out[r.key] = r.version;
  return out;
}

export function saveSettings(db: Db, bag: SettingsBag): void {
  const upsert = db.prepare(
    `INSERT INTO settings (key, value_json, version, updated_at) VALUES (?, ?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, version = settings.version + 1, updated_at = excluded.updated_at`,
  );
  const now = Date.now();
  for (const key of SETTINGS_KEYS) upsert.run(key, JSON.stringify((bag as unknown as Record<string, unknown>)[key]), now);
}

export function publicSettings(bag: SettingsBag): PublicSettings {
  return {
    organization: { ...bag.organization },
    print: {
      ticketDesign: bag.print.ticketDesign,
      enabled: bag.print.enabled,
      footer: bag.print.footer,
      paperWidth: bag.print.paperWidth,
      headerText: bag.print.headerText,
      subHeaderText: bag.print.subHeaderText,
      customText: bag.print.customText,
      showService: bag.print.showService,
      showReason: bag.print.showReason,
      showDateTime: bag.print.showDateTime,
      showPosition: bag.print.showPosition,
      showEta: bag.print.showEta,
    },
    kiosk: { ...bag.kiosk },
    queue: { ...bag.queue },
    display: { ...bag.display },
    audio: { ...bag.audio },
  };
}
