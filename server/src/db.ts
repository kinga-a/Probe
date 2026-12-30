import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createClient, type Client } from '@edgeone/makers-pg';
import { config, refreshConfigFromEnv } from './config.js';
import { hashPassword, newId } from './crypto.js';

export type DbRow = Record<string, unknown>;

export interface DbResult<T extends DbRow = DbRow> {
  rows: T[];
  rowCount: number;
}

export interface Statement {
  all<T extends DbRow = DbRow>(...params: unknown[]): Promise<T[]>;
  get<T extends DbRow = DbRow>(...params: unknown[]): Promise<T | undefined>;
  run(...params: unknown[]): Promise<{ changes: number; lastInsertRowid: number }>;
}

export interface Db {
  exec(sql: string): Promise<void>;
  query<T extends DbRow = DbRow>(sql: string, params?: unknown[]): Promise<DbResult<T>>;
  prepare(sql: string): Statement;
}

const sqliteSchema = `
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

CREATE TABLE IF NOT EXISTS server_service_info (
  server_id TEXT PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
  provider TEXT,
  billing_amount REAL,
  billing_currency TEXT NOT NULL DEFAULT 'CNY',
  billing_cycle TEXT NOT NULL DEFAULT 'monthly',
  due_at INTEGER,
  reminder_days INTEGER NOT NULL DEFAULT 7,
  auto_renew INTEGER NOT NULL DEFAULT 0,
  billing_note TEXT,
  traffic_quota_bytes REAL,
  traffic_used_bytes REAL,
  traffic_rx_bytes REAL,
  traffic_tx_bytes REAL,
  traffic_reset_day INTEGER NOT NULL DEFAULT 1,
  traffic_mode TEXT NOT NULL DEFAULT 'both',
  traffic_alert_percent INTEGER NOT NULL DEFAULT 85,
  traffic_period_start INTEGER,
  traffic_updated_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS domain_assets (
  id TEXT PRIMARY KEY,
  domain TEXT NOT NULL UNIQUE,
  registrar TEXT,
  registrar_expires_at INTEGER,
  renewal_amount REAL,
  renewal_currency TEXT NOT NULL DEFAULT 'CNY',
  renewal_cycle TEXT NOT NULL DEFAULT 'yearly',
  auto_renew INTEGER NOT NULL DEFAULT 0,
  reminder_days INTEGER NOT NULL DEFAULT 30,
  cert_expires_at INTEGER,
  cert_issuer TEXT,
  cert_source TEXT NOT NULL DEFAULT 'manual',
  monitor_id TEXT REFERENCES monitors(id) ON DELETE SET NULL,
  note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_domain_assets_registrar_expiry
  ON domain_assets(registrar_expires_at);
CREATE INDEX IF NOT EXISTS idx_domain_assets_cert_expiry
  ON domain_assets(cert_expires_at);
CREATE INDEX IF NOT EXISTS idx_domain_assets_monitor
  ON domain_assets(monitor_id);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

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

let sqlite: DatabaseSync | null = null;
let pgClient: Client | null = null;
let pgSqlFunctionMissing = false;
let readyPromise: Promise<void> | null = null;

function quoteValue(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  // 现有表结构沿用 SQLite 风格的 0/1 整数布尔，PostgreSQL 也使用 integer。
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'NULL';
    return Number.isInteger(value) ? String(value) : String(value);
  }
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) {
    return `'\\x${Buffer.from(value).toString('hex')}'`;
  }
  return `'${String(value).replaceAll("'", "''")}'`;
}

function bindPostgresSql(sql: string, params: unknown[]): string {
  let index = 0;
  let inSingleQuote = false;
  let result = '';

  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    const next = sql[i + 1];

    if (char === "'") {
      if (inSingleQuote && next === "'") {
        result += "''";
        i += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      result += char;
      continue;
    }

    if (char === '?' && !inSingleQuote) {
      result += quoteValue(params[index]);
      index += 1;
      continue;
    }

    result += char;
  }

  if (index !== params.length) {
    throw new Error(`SQL 参数数量不匹配：占位符 ${index} 个，实际 ${params.length} 个`);
  }

  return result;
}

function translateSqlForPostgres(sql: string): string {
  let translated = sql.trim().replace(/;+\s*$/, '');
  translated = translated.replace(
    /^INSERT\s+OR\s+IGNORE\s+INTO/i,
    'INSERT INTO'
  );
  if (/^INSERT\s+INTO/i.test(translated) && /ON\s+CONFLICT/i.test(translated) === false) {
    translated += '\nON CONFLICT DO NOTHING';
  }
  return translated;
}

async function queryPostgres<T extends DbRow>(sql: string, params: unknown[] = []): Promise<DbResult<T>> {
  if (!pgClient) throw new Error('PostgreSQL 客户端尚未初始化');
  if (pgSqlFunctionMissing) {
    throw new Error('缺少 ep_exec SQL 执行函数，请先执行 db/migrations 中的 PostgreSQL 迁移');
  }

  const finalSql = translateSqlForPostgres(bindPostgresSql(sql, params));
  const { data, error } = await pgClient.rpc('ep_exec', { sql: finalSql });

  if (error) {
    if (error.code === 'PGRST202') pgSqlFunctionMissing = true;
    throw new Error(`PostgreSQL 查询失败：${error.message}${error.code ? ` (${error.code})` : ''}`);
  }

  const payload = Array.isArray(data)
    ? ((data[0] as { ep_exec?: unknown })?.ep_exec ?? data[0])
    : data;

  if (payload && typeof payload === 'object') {
    const result = payload as { rows?: T[]; rowCount?: number };
    return {
      rows: Array.isArray(result.rows) ? result.rows : [],
      rowCount: Number(result.rowCount ?? 0),
    };
  }

  return { rows: [], rowCount: 0 };
}

function isReturningQuery(sql: string): boolean {
  const head = sql.trimStart().toUpperCase();
  return head.startsWith('SELECT') || head.startsWith('WITH') || /\bRETURNING\b/i.test(sql);
}

async function querySqlite<T extends DbRow>(sql: string, params: unknown[] = []): Promise<DbResult<T>> {
  if (!sqlite) throw new Error('SQLite 尚未初始化');
  const statement = sqlite.prepare(sql);

  if (isReturningQuery(sql)) {
    const rows = statement.all(...params) as T[];
    return { rows, rowCount: rows.length };
  }

  const result = statement.run(...params) as { changes?: number | bigint };
  return { rows: [], rowCount: Number(result.changes ?? 0) };
}

async function ensureSqliteColumn(table: string, column: string, definition: string) {
  if (!sqlite) throw new Error('SQLite 尚未初始化');
  const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some((item) => item.name === column)) {
    await execSqlite(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

async function execSqlite(sql: string) {
  if (!sqlite) throw new Error('SQLite 尚未初始化');
  sqlite.exec(sql);
}

async function seedDefaultsAndAdmin(query: <T extends DbRow>(sql: string, params?: unknown[]) => Promise<DbResult<T>>) {
  for (const [key, value] of Object.entries(defaultSettings)) {
    await query(
      'INSERT INTO settings(key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING',
      [key, JSON.stringify(value), Date.now()]
    );
  }

  const countResult = await query<{ count: number | string | bigint }>(
    'SELECT COUNT(*) AS count FROM admins',
    []
  );
  const adminCount = Number(countResult.rows[0]?.count ?? 0);

  if (adminCount === 0) {
    const password = config.adminPassword || 'admin123456';
    await query(
      `INSERT INTO admins(id, username, password_hash, auth_version, created_at)
       VALUES (?, ?, ?, 1, ?)
       ON CONFLICT(username) DO NOTHING`,
      [newId(), config.adminUsername, hashPassword(password), Date.now()]
    );

    if (!config.adminPassword) {
      console.warn('[edgeprobe] 未设置 ADMIN_PASSWORD，已创建开发默认账号 admin / admin123456，请尽快修改或通过环境变量配置。');
    }
  }
}

async function initialize() {
  refreshConfigFromEnv();

  const pgUrl = process.env.DB_URL || process.env.EDGEONE_PG_URL || process.env.MY_PG_URL;
  const pgKey = process.env.DB_SECRET_KEY || process.env.EDGEONE_PG_SECRET_KEY || process.env.MY_PG_SECRET_KEY;

  if (pgUrl && pgKey) {
    pgClient = createClient(pgUrl, pgKey);
    await seedDefaultsAndAdmin(queryPostgres);
    return;
  }

  const dataDir = config.dataDir;
  mkdirSync(dirname(config.dbPath), { recursive: true });
  // 仅常驻 Node/本地模式加载 node:sqlite，避免 EdgeOne 云函数冷启动时解析实验内置模块。
  const { DatabaseSync } = await import('node:sqlite');
  sqlite = new DatabaseSync(config.dbPath);
  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec('PRAGMA busy_timeout = 5000;');
  sqlite.exec(sqliteSchema);

  await ensureSqliteColumn('notification_channels', 'events_json', "TEXT NOT NULL DEFAULT '[]'");
  await ensureSqliteColumn('notification_channels', 'severities_json', "TEXT NOT NULL DEFAULT '[]'");
  await ensureSqliteColumn('notification_channels', 'server_ids_json', "TEXT NOT NULL DEFAULT '[]'");
  await ensureSqliteColumn('notification_channels', 'monitor_ids_json', "TEXT NOT NULL DEFAULT '[]'");
  await ensureSqliteColumn('notification_channels', 'notify_recovery', 'INTEGER NOT NULL DEFAULT 1');
  await ensureSqliteColumn('notification_channels', 'timeout_ms', 'INTEGER NOT NULL DEFAULT 10000');
  await ensureSqliteColumn('notification_channels', 'retry_count', 'INTEGER NOT NULL DEFAULT 1');
  await ensureSqliteColumn('notification_deliveries', 'event', "TEXT NOT NULL DEFAULT 'firing'");
  await ensureSqliteColumn('notification_deliveries', 'attempts', 'INTEGER NOT NULL DEFAULT 1');
  await ensureSqliteColumn('notification_deliveries', 'duration_ms', 'INTEGER');
  await ensureSqliteColumn('servers', 'notify_enabled', 'INTEGER NOT NULL DEFAULT 1');
  await ensureSqliteColumn('servers', 'channel_ids_json', "TEXT NOT NULL DEFAULT '[]'");
  await ensureSqliteColumn('monitors', 'group_name', "TEXT NOT NULL DEFAULT 'default'");
  await ensureSqliteColumn('monitors', 'notify_enabled', 'INTEGER NOT NULL DEFAULT 1');
  await ensureSqliteColumn('monitors', 'channel_ids_json', "TEXT NOT NULL DEFAULT '[]'");
  await ensureSqliteColumn('admins', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0');
  await ensureSqliteColumn('admins', 'totp_secret_enc', 'TEXT');
  await ensureSqliteColumn('admins', 'totp_enabled_at', 'INTEGER');

  await seedDefaultsAndAdmin(querySqlite);
}

export function configureRuntimeEnv(env?: Record<string, unknown>) {
  if (!env) return;
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string' && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
  refreshConfigFromEnv();
}

export function ensureDbReady(): Promise<void> {
  if (!readyPromise) {
    readyPromise = initialize().catch((error) => {
      readyPromise = null;
      throw error;
    });
  }
  return readyPromise;
}

async function query<T extends DbRow = DbRow>(sql: string, params: unknown[] = []): Promise<DbResult<T>> {
  await ensureDbReady();
  if (pgClient) return queryPostgres<T>(sql, params);
  return querySqlite<T>(sql, params);
}

export const db: Db = {
  async exec(sql: string) {
    await ensureDbReady();
    if (pgClient) {
      const statements = sql.split(';').map((item) => item.trim()).filter(Boolean);
      for (const statement of statements) await queryPostgres(statement, []);
      return;
    }
    await execSqlite(sql);
  },

  query,

  prepare(sql: string): Statement {
    return {
      async all<T extends DbRow = DbRow>(...params: unknown[]) {
        return (await query<T>(sql, params)).rows;
      },
      async get<T extends DbRow = DbRow>(...params: unknown[]) {
        const result = await query<T>(sql, params);
        return result.rows[0] as T | undefined;
      },
      async run(...params: unknown[]) {
        const result = await query(sql, params);
        return { changes: result.rowCount, lastInsertRowid: 0 };
      },
    };
  },
};

export async function getSettings(): Promise<Record<string, unknown>> {
  const rows = await db.prepare('SELECT key, value_json FROM settings').all<{
    key: string;
    value_json: string;
  }>();

  const result: Record<string, unknown> = { ...defaultSettings };
  for (const row of rows) {
    try {
      result[row.key] = JSON.parse(row.value_json);
    } catch {
      result[row.key] = row.value_json;
    }
  }
  return result;
}

export async function updateSettings(patch: Record<string, unknown>) {
  const now = Date.now();
  for (const [key, value] of Object.entries(patch)) {
    await db.prepare(`
      INSERT INTO settings(key, value_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `).run(key, JSON.stringify(value), now);
  }
  return getSettings();
}
