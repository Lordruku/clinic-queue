// Начальная схема. Номер миграции растущий; применяются транзакционно (migrate.ts).
export const MIGRATION_001 = `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  login TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','operator')),
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  window_id TEXT NULL REFERENCES windows(id),
  enabled INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE services (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  prefix TEXT UNIQUE NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  default_duration_sec INTEGER NOT NULL DEFAULT 300,
  description TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE reasons (
  id TEXT PRIMARY KEY,
  parent_id TEXT NULL REFERENCES reasons(id) ON DELETE RESTRICT,
  node_type TEXT NOT NULL CHECK (node_type IN ('category','action')),
  service_id TEXT NULL REFERENCES services(id),
  title TEXT NOT NULL,
  subtitle TEXT,
  confirmation_text TEXT,
  icon_key TEXT,
  color TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK ((node_type='category' AND service_id IS NULL) OR (node_type='action' AND service_id IS NOT NULL))
);
CREATE INDEX idx_reasons_parent ON reasons(parent_id, sort_order);

CREATE TABLE windows (
  id TEXT PRIMARY KEY,
  number TEXT UNIQUE NOT NULL,
  name TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE window_services (
  window_id TEXT NOT NULL REFERENCES windows(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL REFERENCES services(id),
  PRIMARY KEY (window_id, service_id)
);

CREATE TABLE tickets (
  id TEXT PRIMARY KEY,
  business_date TEXT NOT NULL,
  service_id TEXT NOT NULL REFERENCES services(id),
  reason_id TEXT NULL REFERENCES reasons(id),
  reason_title_snapshot TEXT,
  service_name_snapshot TEXT NOT NULL,
  prefix_snapshot TEXT NOT NULL,
  daily_number INTEGER NOT NULL,
  display_number TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('waiting','called','serving','done','no_show','cancelled')),
  window_id TEXT NULL REFERENCES windows(id),
  source TEXT NOT NULL CHECK (source IN ('kiosk','desk')),
  created_by TEXT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  queue_entered_at INTEGER NOT NULL,
  called_at INTEGER NULL,
  serving_at INTEGER NULL,
  finished_at INTEGER NULL,
  no_show_deadline INTEGER NULL,
  cancel_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  tracking_token_hash TEXT NOT NULL,
  UNIQUE (business_date, service_id, daily_number),
  UNIQUE (business_date, display_number)
);
CREATE UNIQUE INDEX ux_tickets_active_window ON tickets(window_id) WHERE status IN ('called','serving');
CREATE INDEX idx_tickets_queue ON tickets(business_date, status, priority DESC, queue_entered_at, id);
CREATE INDEX idx_tickets_service ON tickets(service_id, business_date, status);

CREATE TABLE daily_counters (
  business_date TEXT NOT NULL,
  service_id TEXT NOT NULL REFERENCES services(id),
  last_number INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (business_date, service_id)
);

CREATE TABLE calls (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tickets(id),
  window_id TEXT NOT NULL REFERENCES windows(id),
  operator_id TEXT NULL REFERENCES users(id),
  call_number INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('initial','repeat')),
  announced_number TEXT NOT NULL,
  window_number_snapshot TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_calls_ticket ON calls(ticket_id);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE audit (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT NULL REFERENCES users(id),
  actor_kind TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  request_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_audit_time ON audit(created_at);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  csrf_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE operator_leases (
  window_id TEXT PRIMARY KEY REFERENCES windows(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  session_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE print_jobs (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tickets(id),
  driver TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','printing','succeeded','failed','unknown')),
  copies INTEGER NOT NULL DEFAULT 1,
  attempts INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  document_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  completed_at INTEGER NULL
);
CREATE INDEX idx_print_ticket ON print_jobs(ticket_id);

CREATE TABLE idempotency_keys (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (scope, key)
);

CREATE TABLE events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`;