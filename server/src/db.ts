import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { hashPassword, newId } from './crypto.js';

mkdirSync(dirname(config.dbPath), { recursive: true });

export const db = new DatabaseSync(config.dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

const schema = `
CREATE TABLE IF NOT EXISTS admins (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  auth_version INTEGER NOT NULL DEFAULT 1,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  totp_secret_enc TEXT,
  totp_enabled_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS totp_recovery_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(admin_id) REFERENCES admins(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_recovery_admin ON totp_recovery_codes(admin_id, used_at);

CREATE TABLE IF NOT EXISTS mcp_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  scopes_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_used_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS servers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  group_name TEXT NOT NULL DEFAULT 'default',
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  public_visible INTEGER NOT NULL DEFAULT 0,
  notify_enabled INTEGER NOT NULL DEFAULT 1,
  channel_ids_json TEXT NOT NULL DEFAULT '[]',
  os TEXT,
  arch TEXT,
  hostname TEXT,
  agent_version TEXT,
  last_seen_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS metrics_latest (
  server_id TEXT PRIMARY KEY,
  agent_ts INTEGER,
  received_at INTEGER NOT NULL,
  cpu_percent REAL,
  memory_percent REAL,
  memory_used_bytes REAL,
  memory_total_bytes REAL,
  swap_used_bytes REAL,
  disk_percent REAL,
  disk_used_bytes REAL,
  disk_total_bytes REAL,
  net_rx_bps REAL,
  net_tx_bps REAL,
  load_1 REAL,
  load_5 REAL,
  load_15 REAL,
  uptime_seconds REAL,
  payload_json TEXT NOT NULL,
  FOREIGN KEY(server_id) REFERENCES servers(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS metrics_raw (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id TEXT NOT NULL,
  agent_ts INTEGER,
  received_at INTEGER NOT NULL,
  cpu_percent REAL,
  memory_percent REAL,
  disk_percent REAL,
  net_rx_bps REAL,
  net_tx_bps REAL,
  load_1 REAL,
  payload_json TEXT NOT NULL,
  FOREIGN KEY(server_id) REFERENCES servers(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_metrics_server_time ON metrics_raw(server_id, received_at);

CREATE TABLE IF NOT EXISTS monitors (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'GET',
  interval_seconds INTEGER NOT NULL DEFAULT 60,
  timeout_ms INTEGER NOT NULL DEFAULT 10000,
  expected_status TEXT NOT NULL DEFAULT '200-399',
  keyword TEXT,
  failure_threshold INTEGER NOT NULL DEFAULT 3,
  enabled INTEGER NOT NULL DEFAULT 1,
  group_name TEXT NOT NULL DEFAULT 'default',
  notify_enabled INTEGER NOT NULL DEFAULT 1,
  channel_ids_json TEXT NOT NULL DEFAULT '[]',
  last_checked_at INTEGER,
  last_success INTEGER,
  last_latency_ms INTEGER,
  last_status_code INTEGER,
  last_error TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS check_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  monitor_id TEXT NOT NULL,
  checked_at INTEGER NOT NULL,
  success INTEGER NOT NULL,
  status_code INTEGER,
  latency_ms INTEGER,
  error TEXT,
  source TEXT NOT NULL DEFAULT 'local',
  FOREIGN KEY(monitor_id) REFERENCES monitors(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_checks_monitor_time ON check_results(monitor_id, checked_at);

CREATE TABLE IF NOT EXISTS alert_events (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL,
  server_id TEXT,
  monitor_id TEXT,
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  status TEXT NOT NULL DEFAULT 'firing',
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  context_json TEXT NOT NULL DEFAULT '{}',
  started_at INTEGER NOT NULL,
  resolved_at INTEGER,
  last_sent_at INTEGER,
  send_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alerts_status_time ON alert_events(status, started_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_alerts_active_dedupe
  ON alert_events(dedupe_key) WHERE status = 'firing';

CREATE TABLE IF NOT EXISTS notification_channels (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  config_json TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  events_json TEXT NOT NULL DEFAULT '[]',
  severities_json TEXT NOT NULL DEFAULT '[]',
  server_ids_json TEXT NOT NULL DEFAULT '[]',
  monitor_ids_json TEXT NOT NULL DEFAULT '[]',
  notify_recovery INTEGER NOT NULL DEFAULT 1,
  timeout_ms INTEGER NOT NULL DEFAULT 10000,
  retry_count INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  alert_id TEXT,
  channel_id TEXT,
  event TEXT NOT NULL DEFAULT 'firing',
  success INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 1,
  duration_ms INTEGER,
  response TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

db.exec(schema);

function ensureColumn(table: string, column: string, definition: string) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('notification_channels', 'events_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('notification_channels', 'severities_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('notification_channels', 'server_ids_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('notification_channels', 'monitor_ids_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('notification_channels', 'notify_recovery', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('notification_channels', 'timeout_ms', 'INTEGER NOT NULL DEFAULT 10000');
ensureColumn('notification_channels', 'retry_count', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('notification_deliveries', 'event', "TEXT NOT NULL DEFAULT 'firing'");
ensureColumn('notification_deliveries', 'attempts', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('notification_deliveries', 'duration_ms', 'INTEGER');
ensureColumn('servers', 'notify_enabled', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('servers', 'channel_ids_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('monitors', 'group_name', "TEXT NOT NULL DEFAULT 'default'");
ensureColumn('monitors', 'notify_enabled', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('monitors', 'channel_ids_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('admins', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('admins', 'totp_secret_enc', 'TEXT');
ensureColumn('admins', 'totp_enabled_at', 'INTEGER');

const defaultSettings: Record<string, unknown> = {
  siteName: 'EdgeProbe',
  publicBaseUrl: '',
  offlineThresholdSeconds: config.offlineThresholdSeconds,
  cpuThreshold: 90,
  memoryThreshold: 90,
  diskThreshold: 90,
  httpFailureThreshold: 3,
  rawRetentionDays: config.rawRetentionDays,
  checkRetentionDays: config.checkRetentionDays,
};

const insertSetting = db.prepare(
  'INSERT OR IGNORE INTO settings(key, value_json, updated_at) VALUES (?, ?, ?)'
);
for (const [key, value] of Object.entries(defaultSettings)) {
  insertSetting.run(key, JSON.stringify(value), Date.now());
}

const adminCount = db.prepare('SELECT COUNT(*) AS count FROM admins').get() as { count: number | bigint };
if (Number(adminCount.count) === 0) {
  const password = config.adminPassword || 'admin123456';
  db.prepare(`
    INSERT INTO admins(id, username, password_hash, auth_version, created_at)
    VALUES (?, ?, ?, 1, ?)
  `).run(newId(), config.adminUsername, hashPassword(password), Date.now());

  if (!config.adminPassword) {
    console.warn('[edgeprobe] 未设置 ADMIN_PASSWORD，已创建开发默认账号 admin / admin123456，请尽快修改或通过环境变量配置。');
  }
}

export function getSettings(): Record<string, any> {
  const rows = db.prepare('SELECT key, value_json FROM settings').all() as Array<{
    key: string;
    value_json: string;
  }>;
  const result: Record<string, any> = { ...defaultSettings };
  for (const row of rows) {
    try {
      result[row.key] = JSON.parse(row.value_json);
    } catch {
      result[row.key] = row.value_json;
    }
  }
  return result;
}

export function updateSettings(patch: Record<string, unknown>) {
  const now = Date.now();
  const stmt = db.prepare(`
    INSERT INTO settings(key, value_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
  `);
  for (const [key, value] of Object.entries(patch)) {
    stmt.run(key, JSON.stringify(value), now);
  }
  return getSettings();
}
