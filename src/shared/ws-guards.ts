// Правила видимости событий по панелям (используют серверная шина и WS-догон).
import type { WsEventType } from './dto';

export type { WsEnvelope } from './dto';

export function eventVisibleForPanel(type: WsEventType, panel: string): boolean {
  switch (type) {
    case 'call.announced':
      return panel === 'display' || panel === 'operator' || panel === 'admin';
    case 'queue.changed':
      return panel === 'display' || panel === 'operator' || panel === 'admin';
    case 'ticket.updated':
      return panel === 'operator' || panel === 'admin' || panel === 'kiosk' || panel === 'desk';
    case 'window.updated':
      return panel === 'operator' || panel === 'admin' || panel === 'display';
    case 'catalog.changed':
      return panel === 'kiosk' || panel === 'desk' || panel === 'admin';
    case 'settings.changed':
      return panel !== 'operator';
    case 'print.updated':
      return panel === 'desk' || panel === 'admin';
    case 'system.day-changed':
      return true;
    case 'session.revoked':
    case 'resync.required':
      return true;
    default:
      return false;
  }
}