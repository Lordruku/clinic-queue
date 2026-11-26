// Общие контракты сервера и веба: статусы, события, DTO панелей.

export type TicketStatus = 'waiting' | 'called' | 'serving' | 'done' | 'no_show' | 'cancelled';
export type UserRole = 'admin' | 'operator';
export type Capability = 'operator.call' | 'desk.issue' | 'desk.priority';
export type NodeType = 'category' | 'action';
export type TicketSource = 'kiosk' | 'desk';
export type Panel = 'kiosk' | 'operator' | 'display' | 'admin' | 'desk';

export const CAPABILITIES: Capability[] = ['desk.issue', 'desk.priority'];

// ---------- Справочники ----------

export interface ServiceDto {
  id: string;
  name: string;
  prefix: string;
  enabled: boolean;
  defaultDurationSec: number;
  basePriority: number;
  description: string | null;
  version: number;
}

export interface ReasonNodeDto {
  id: string;
  parentId: string | null;
  nodeType: NodeType;
  serviceId: string | null;
  title: string;
  subtitle: string | null;
  confirmationText: string | null;
  iconKey: string | null;
  color: string | null;
  sortOrder: number;
  enabled: boolean;
  version: number;
}

export interface WindowDto {
  id: string;
  number: string;
  name: string | null;
  enabled: boolean;
  serviceIds: string[];
  version: number;
}

export interface UserDto {
  id: string;
  login: string;
  displayName: string;
  role: UserRole;
  capabilities: Capability[];
  windowId: string | null;
  enabled: boolean;
  mustChangePassword: boolean;
}

// ---------- Талоны ----------

export interface TicketDto {
  id: string;
  businessDate: string;
  displayNumber: string;
  serviceId: string;
  serviceName: string;
  reasonTitle: string | null;
  status: TicketStatus;
  priority: number;
  windowId: string | null;
  windowNumber: string | null;
  source: TicketSource;
  createdAt: number;
  queueEnteredAt: number;
  calledAt: number | null;
  lastCallAt?: number | null;
  servingAt: number | null;
  finishedAt: number | null;
  noShowDeadline: number | null;
  position: number | null;
  etaSec: number | null;
  version: number;
}

export interface IssuedTicketDto {
  ticketId: string;
  displayNumber: string;
  businessDate: string;
  status: TicketStatus;
  serviceName: string;
  position: number | null;
  etaSec: number | null;
  trackingToken: string;
}

// ---------- Настройки (публичная часть) ----------

export type TicketDesign = 'standard' | 'compact' | 'ultra';

export interface PrintSettings {
  ticketDesign: TicketDesign;
  enabled: boolean;
  driver: 'mock' | 'escpos' | 'system';
  paperWidth: '80mm' | '58mm';
  headerText: string;
  subHeaderText: string;
  footer: string;
  showService: boolean;
  showReason: boolean;
  showDateTime: boolean;
  showPosition: boolean;
  showEta: boolean;
  customText: string;
  devicePath?: string;
  networkHost?: string;
  networkPort?: number;
}

export type DisplayStyle = 'classic' | 'arrow' | 'arrow_refined' | 'shared' | 'split' | 'columns' | 'flow';

export interface PublicSettings {
  print: Omit<PrintSettings, 'driver' | 'devicePath' | 'networkHost' | 'networkPort'>;
  organization: { name: string; timezone: string; faviconUrl?: string };
  kiosk: { title: string; inactivitySec: number; ticketScreenSec: number; confirmationEnabled: boolean; autoPrint: boolean; printMethod: 'browser' | 'server' | 'both' };
  queue: { noShowSec: number; recallLimit: number; recallCooldownSec: number };
  display: { windowIds: string[]; waitingLimit: number; locale: string; style: DisplayStyle; styleSwitcher: boolean };
  audio: { mode: 'chime_then_speech' | 'chime' | 'speech' | 'off'; volume: number };
}

// ---------- Табло ----------

export interface DisplaySlot {
  windowId: string;
  windowNumber: string;
  windowName: string | null;
  current: { displayNumber: string; serviceName: string; status: 'called' | 'serving'; calledAt: number } | null;
}

export interface DisplayWaitingItem {
  displayNumber: string;
  serviceName: string;
  queueOrder?: number;
  etaSec?: number | null;
}

export interface DisplaySnapshot {
  revision: number;
  businessDate: string;
  organization: string;
  slots: DisplaySlot[];
  waiting: DisplayWaitingItem[];
  audio: PublicSettings['audio'];
  configured: boolean;
  style: DisplayStyle;
  styleSwitcher: boolean;
}

// ---------- Снапшоты персонала ----------

export interface WindowStateDto {
  window: WindowDto;
  activeTicket: TicketDto | null;
  leaseOwner: { userId: string; displayName: string; sessionIdHint: string; expiresAt: number; isMine: boolean; isMySession: boolean } | null;
}

export interface StaffSnapshot {
  revision: number;
  businessDate: string;
  me: UserDto | null;
  windows: WindowStateDto[];
  queue: TicketDto[];
  settings: PublicSettings;
  services: ServiceDto[];
}

// ---------- WS-события ----------

export type WsEventType =
  | 'queue.changed'
  | 'ticket.updated'
  | 'call.announced'
  | 'window.updated'
  | 'catalog.changed'
  | 'settings.changed'
  | 'print.updated'
  | 'session.revoked'
  | 'resync.required'
  | 'system.day-changed';

export interface WsEnvelope {
  eventId: number;
  type: WsEventType;
  occurredAt: number;
  revision: number;
  payload: Record<string, unknown>;
}

export interface CallAnnouncedPayload {
  callId: string;
  ticketNumber: string;
  windowId: string;
  windowNumber: string;
  repeat: boolean;
  deadline: number | null;
}

export interface TicketUpdatedPayload {
  ticketId: string;
  displayNumber: string;
  status: TicketStatus;
  position: number | null;
  etaSec: number | null;
}

// ---------- Общие ответы ----------

export interface ApiError {
  error: { code: string; message: string; details?: unknown };
  requestId?: string;
}

export interface AuthMeDto {
  user: UserDto;
  csrfToken: string;
  window: WindowDto | null;
  lease: { windowId: string; expiresAt: number } | null;
}
export interface OperatorStatsDto {
  queue: { totalWaiting: number; longestWaitSec: number | null; byService: { serviceId: string; serviceName: string; count: number }[] };
  shift: { totalCompleted: number; totalNoShow: number; avgServiceSec: number | null; byService: { serviceId: string; serviceName: string; count: number }[]; recentTickets: { displayNumber: string; serviceName: string; durationSec: number; finishedAt: number }[] };
}
