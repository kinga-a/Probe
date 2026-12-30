import { Hono } from 'hono';
import { z } from 'zod';
import { db, getSettings, updateSettings } from './db.js';
import { config } from './config.js';
import { newId, randomToken, sha256, tokenPrefix, verifyPassword } from './crypto.js';
import {
  authMiddleware,
  clearSessionCookie,
  createSession,
  setSessionCookie,
} from './auth.js';
import { evaluateMetricAlerts, resolveAlert } from './alerts.js';
import { checkHttpMonitor, evaluateDomainAsset, evaluateServiceInfo, runCronTick } from './cron.js';
import { channelToApi, mergeChannelConfig, sendChannelTest } from './notify.js';
import {
  buildOtpAuthUrl,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotp,
} from './totp.js';
import { handleMcpRequest, MCP_SCOPES } from './mcp.js';
import {
  clearStatusCookie,
  setStatusCookie,
  statusAuthMiddleware,
  verifyStatusPassword,
} from './status.js';
import type { AppVariables, MetricInput } from './types.js';

export const app = new Hono();

const metricSchema = z
  .object({
    cpu_percent: z.number().finite().optional(),
    memory_percent: z.number().finite().optional(),
    memory_used_bytes: z.number().finite().optional(),
    memory_total_bytes: z.number().finite().optional(),
    swap_used_bytes: z.number().finite().optional(),
    disk_percent: z.number().finite().optional(),
    disk_used_bytes: z.number().finite().optional(),
    disk_total_bytes: z.number().finite().optional(),
    net_rx_bps: z.number().finite().optional(),
    net_tx_bps: z.number().finite().optional(),
    load_1: z.number().finite().optional(),
    load_5: z.number().finite().optional(),
    load_15: z.number().finite().optional(),
    uptime_seconds: z.number().finite().optional(),
    disks: z.array(z.object({
      name: z.string().max(256).optional(),
      mount_point: z.string().max(512).optional(),
      file_system: z.string().max(128).optional(),
      total_bytes: z.number().finite().nonnegative().optional(),
      available_bytes: z.number().finite().nonnegative().optional(),
    })).max(64).optional(),
  })
  .partial();

const reportSchema = z.object({
  timestamp: z.number().finite().optional(),
  agent_version: z.string().max(64).optional(),
  host: z
    .object({
      hostname: z.string().max(128).optional(),
      os: z.string().max(128).optional(),
      arch: z.string().max(64).optional(),
      kernel: z.string().max(128).optional(),
      cpuModel: z.string().max(256).optional(),
      cpuCores: z.number().int().positive().max(1024).optional(),
    })
    .partial()
    .optional(),
  metrics: metricSchema,
});

const serverCreateSchema = z.object({
  name: z.string().min(1).max(64),
  group_name: z.string().max(64).default('default'),
  notifyEnabled: z.boolean().default(true),
  channelIds: z.array(z.string().max(64)).default([]),
});

const serverUpdateSchema = z.object({
  name: z.string().min(1).max(64).optional(),
  group_name: z.string().max(64).optional(),
  enabled: z.boolean().optional(),
  public_visible: z.boolean().optional(),
  notifyEnabled: z.boolean().optional(),
  channelIds: z.array(z.string().max(64)).optional(),
});

const serviceInfoSchema = z.object({
  provider: z.string().trim().max(128).nullish(),
  billingAmount: z.number().finite().nonnegative().nullish(),
  billingCurrency: z.string().trim().min(3).max(8).optional(),
  billingCycle: z.enum(['monthly', 'quarterly', 'yearly', 'one_time']).optional(),
  dueAt: z.number().finite().nullable().optional(),
  reminderDays: z.number().int().min(0).max(365).optional(),
  autoRenew: z.boolean().optional(),
  billingNote: z.string().trim().max(500).nullish(),
  trafficQuotaBytes: z.number().finite().nonnegative().nullish(),
  trafficUsedBytes: z.number().finite().nonnegative().nullish(),
  trafficRxBytes: z.number().finite().nonnegative().nullish(),
  trafficTxBytes: z.number().finite().nonnegative().nullish(),
  trafficResetDay: z.number().int().min(1).max(28).optional(),
  trafficMode: z.enum(['both', 'inbound', 'outbound']).optional(),
  trafficAlertPercent: z.number().int().min(1).max(100).optional(),
  trafficPeriodStart: z.number().finite().nullable().optional(),
});

const domainAssetSchema = z.object({
  domain: z.string().trim().min(1).max(253).regex(/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i, '请输入正确的域名'),
  registrar: z.string().trim().max(128).nullish(),
  registrarExpiresAt: z.number().finite().nullable().optional(),
  renewalAmount: z.number().finite().nonnegative().nullish(),
  renewalCurrency: z.string().trim().min(3).max(8).optional(),
  renewalCycle: z.enum(['monthly', 'quarterly', 'yearly', 'one_time']).optional(),
  autoRenew: z.boolean().optional(),
  reminderDays: z.number().int().min(0).max(365).optional(),
  certExpiresAt: z.number().finite().nullable().optional(),
  certIssuer: z.string().trim().max(128).nullish(),
  monitorId: z.string().max(64).nullable().optional(),
  note: z.string().trim().max(500).nullish(),
});

const monitorSchema = z.object({
  name: z.string().min(1).max(64),
  url: z.string().url(),
  method: z.enum(['GET', 'HEAD']).default('GET'),
  interval_seconds: z.number().int().min(30).max(3600).default(60),
  timeout_ms: z.number().int().min(1000).max(30000).default(10000),
  expected_status: z.string().max(64).default('200-399'),
  keyword: z.string().max(256).nullable().optional(),
  failure_threshold: z.number().int().min(1).max(20).default(3),
  enabled: z.boolean().default(true),
  group_name: z.string().max(64).default('default'),
  notifyEnabled: z.boolean().default(true),
  channelIds: z.array(z.string().max(64)).default([]),
});

const channelSchema = z.object({
  type: z.enum(['webhook', 'bark']),
  name: z.string().min(1).max(64),
  enabled: z.boolean().default(true),
  config: z.record(z.any()),
  events: z.array(z.string().max(32)).default([]),
  severities: z.array(z.enum(['info', 'warning', 'critical'])).default([]),
  serverIds: z.array(z.string().max(64)).default([]),
  monitorIds: z.array(z.string().max(64)).default([]),
  notifyRecovery: z.boolean().default(true),
  timeoutMs: z.number().int().min(1000).max(30000).default(10000),
  retryCount: z.number().int().min(0).max(3).default(1),
});

function badRequest(c: any, message: string) {
  return c.json({ error: message }, 400);
}

function parseJsonArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

async function consumeRecoveryCode(adminId: string, code: string): Promise<boolean> {
  const codeHash = hashRecoveryCode(code);
  const row = await db
    .prepare(`
      SELECT id FROM totp_recovery_codes
      WHERE admin_id = ? AND code_hash = ? AND used_at IS NULL
    `)
    .get(adminId, codeHash) as { id: number } | undefined;
  if (!row) return false;
  await db.prepare('UPDATE totp_recovery_codes SET used_at = ? WHERE id = ?')
    .run(Date.now(), row.id);
  return true;
}

async function replaceRecoveryCodes(adminId: string, codes: string[]) {
  const now = Date.now();
  await db.prepare('DELETE FROM totp_recovery_codes WHERE admin_id = ?').run(adminId);
  const stmt = db.prepare(`
    INSERT INTO totp_recovery_codes(admin_id, code_hash, created_at)
    VALUES (?, ?, ?)
  `);
  for (const code of codes) await stmt.run(adminId, hashRecoveryCode(code), now);
}

function publicServer(row: any) {
  if (!row) return row;
  const { token_hash, channel_ids_json, ...safe } = row;
  return {
    ...safe,
    notifyEnabled: row.notify_enabled == null ? true : row.notify_enabled === 1,
    channelIds: parseJsonArray(channel_ids_json),
  };
}

function monitorToApi(row: any) {
  if (!row) return row;
  const { channel_ids_json, ...safe } = row;
  return {
    ...safe,
    notifyEnabled: row.notify_enabled == null ? true : row.notify_enabled === 1,
    channelIds: parseJsonArray(channel_ids_json),
  };
}

function rangeToMs(range: string): number {
  switch (range) {
    case '1h':
      return 3600_000;
    case '6h':
      return 6 * 3600_000;
    case '7d':
      return 7 * 86400_000;
    case '24h':
    default:
      return 24 * 3600_000;
  }
}

async function monitorStats(monitorId: string, rangeMs: number, heartbeatLimit = 60) {
  const since = Date.now() - rangeMs;
  const agg = await db
    .prepare(`
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(success), 0) AS success,
        AVG(latency_ms) AS avg_latency,
        MIN(latency_ms) AS min_latency,
        MAX(latency_ms) AS max_latency
      FROM check_results
      WHERE monitor_id = ? AND checked_at >= ?
    `)
    .get(monitorId, since) as any;

  const heartbeats = await db
    .prepare(`
      SELECT checked_at, success, status_code, latency_ms, error
      FROM check_results
      WHERE monitor_id = ?
      ORDER BY checked_at DESC
      LIMIT ?
    `)
    .all(monitorId, heartbeatLimit);
  heartbeats.reverse();

  const total = Number(agg.total || 0);
  const success = Number(agg.success || 0);
  return {
    total,
    success,
    failed: total - success,
    uptime: total ? Number(((success / total) * 100).toFixed(2)) : null,
    avgLatency: agg.avg_latency ? Math.round(Number(agg.avg_latency)) : null,
    minLatency: agg.min_latency != null ? Number(agg.min_latency) : null,
    maxLatency: agg.max_latency != null ? Number(agg.max_latency) : null,
    heartbeats,
  };
}

app.get('/api/healthz', (c) => c.json({ ok: true, time: Date.now() }));

app.post('/api/status/unlock', async (c) => {
  if (!config.statusPassword) {
    return c.json({ error: '状态页访问密码未配置，请设置 STATUS_PASSWORD 后重新部署。' }, 503);
  }
  const body = await c.req.json().catch(() => null) as { password?: string } | null;
  if (!verifyStatusPassword(body?.password || '')) {
    return c.json({ error: '访问密码错误' }, 401);
  }
  setStatusCookie(c as any);
  return c.json({ ok: true });
});

app.post('/api/status/logout', (c) => {
  clearStatusCookie(c as any);
  return c.json({ ok: true });
});

app.get('/api/status/overview', statusAuthMiddleware, async (c) => {
  const since = Date.now() - 24 * 60 * 60 * 1000;
  const monitors = await db.prepare(`
    SELECT m.id, m.name, m.group_name, m.enabled, m.last_success,
           m.last_checked_at, m.last_latency_ms, m.last_status_code,
           COUNT(c.id) AS result_total,
           SUM(CASE WHEN c.success = 1 THEN 1 ELSE 0 END) AS result_success
    FROM monitors m
    LEFT JOIN check_results c
      ON c.monitor_id = m.id AND c.checked_at >= ?
    WHERE m.enabled = 1
    GROUP BY m.id, m.name, m.group_name, m.enabled, m.last_success,
             m.last_checked_at, m.last_latency_ms, m.last_status_code
    ORDER BY m.name ASC
  `).all(since) as any[];

  const services = await db.prepare(`
    SELECT s.id AS server_id, s.name,
           i.provider, i.billing_amount, i.billing_currency, i.billing_cycle,
           i.due_at, i.reminder_days, i.auto_renew, i.billing_note,
           i.traffic_quota_bytes, i.traffic_used_bytes, i.traffic_rx_bytes,
           i.traffic_tx_bytes, i.traffic_reset_day, i.traffic_mode,
           i.traffic_alert_percent, i.traffic_updated_at
    FROM server_service_info i
    JOIN servers s ON s.id = i.server_id
    WHERE s.enabled = 1
      AND (
        i.billing_amount IS NOT NULL
        OR i.due_at IS NOT NULL
        OR i.traffic_quota_bytes IS NOT NULL
      )
    ORDER BY i.due_at ASC NULLS LAST, s.name ASC
  `).all() as any[];

  return c.json({
    generatedAt: Date.now(),
    monitors: monitors.map((m) => {
      const total = Number(m.result_total || 0);
      const success = Number(m.result_success || 0);
      return {
        id: m.id,
        name: m.name,
        groupName: m.group_name,
        currentUp: m.last_success === 1,
        checked: !!m.last_checked_at,
        lastCheckedAt: m.last_checked_at,
        latencyMs: m.last_latency_ms,
        statusCode: m.last_status_code,
        uptime24h: total ? Number((success / total * 100).toFixed(2)) : null,
      };
    }),
    services: services.map((i) => ({
      serverId: i.server_id,
      name: i.name,
      provider: i.provider,
      billingAmount: i.billing_amount == null ? null : Number(i.billing_amount),
      billingCurrency: i.billing_currency,
      billingCycle: i.billing_cycle,
      dueAt: i.due_at == null ? null : Number(i.due_at),
      reminderDays: Number(i.reminder_days),
      autoRenew: !!i.auto_renew,
      billingNote: i.billing_note,
      trafficQuotaBytes: i.traffic_quota_bytes == null ? null : Number(i.traffic_quota_bytes),
      trafficUsedBytes: i.traffic_used_bytes == null ? null : Number(i.traffic_used_bytes),
      trafficRxBytes: i.traffic_rx_bytes == null ? null : Number(i.traffic_rx_bytes),
      trafficTxBytes: i.traffic_tx_bytes == null ? null : Number(i.traffic_tx_bytes),
      trafficResetDay: Number(i.traffic_reset_day),
      trafficMode: i.traffic_mode,
      trafficAlertPercent: Number(i.traffic_alert_percent),
      trafficUpdatedAt: i.traffic_updated_at == null ? null : Number(i.traffic_updated_at),
    })),
  });
});

app.post('/api/agent/report', async (c) => {
  const auth = c.req.header('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : c.req.header('X-Agent-Token');
  if (!token) return c.json({ error: '缺少 Agent Token' }, 401);

  const server = await db
    .prepare('SELECT * FROM servers WHERE token_hash = ? AND enabled = 1')
    .get(sha256(token)) as any;
  if (!server) return c.json({ error: 'Token 无效或服务器已停用' }, 401);

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return badRequest(c, '请求体不是合法 JSON');
  }

  const parsed = reportSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: '指标格式错误', details: parsed.error.flatten() }, 400);
  }

  const data = parsed.data;
  const now = Date.now();
  const agentTs = data.timestamp || now;
  const m: MetricInput = data.metrics || {};
  const host = data.host || {};

  await db.prepare(`
    UPDATE servers SET
      hostname = COALESCE(?, hostname),
      os = COALESCE(?, os),
      arch = COALESCE(?, arch),
      agent_version = COALESCE(?, agent_version),
      last_seen_at = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    host.hostname || null,
    host.os || null,
    host.arch || null,
    data.agent_version || null,
    now,
    now,
    server.id
  );

  await db.prepare(`
    INSERT INTO metrics_latest(
      server_id, agent_ts, received_at, cpu_percent, memory_percent,
      memory_used_bytes, memory_total_bytes, swap_used_bytes, disk_percent,
      disk_used_bytes, disk_total_bytes, net_rx_bps, net_tx_bps,
      load_1, load_5, load_15, uptime_seconds, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(server_id) DO UPDATE SET
      agent_ts=excluded.agent_ts,
      received_at=excluded.received_at,
      cpu_percent=excluded.cpu_percent,
      memory_percent=excluded.memory_percent,
      memory_used_bytes=excluded.memory_used_bytes,
      memory_total_bytes=excluded.memory_total_bytes,
      swap_used_bytes=excluded.swap_used_bytes,
      disk_percent=excluded.disk_percent,
      disk_used_bytes=excluded.disk_used_bytes,
      disk_total_bytes=excluded.disk_total_bytes,
      net_rx_bps=excluded.net_rx_bps,
      net_tx_bps=excluded.net_tx_bps,
      load_1=excluded.load_1,
      load_5=excluded.load_5,
      load_15=excluded.load_15,
      uptime_seconds=excluded.uptime_seconds,
      payload_json=excluded.payload_json
  `).run(
    server.id,
    agentTs,
    now,
    m.cpu_percent ?? null,
    m.memory_percent ?? null,
    m.memory_used_bytes ?? null,
    m.memory_total_bytes ?? null,
    m.swap_used_bytes ?? null,
    m.disk_percent ?? null,
    m.disk_used_bytes ?? null,
    m.disk_total_bytes ?? null,
    m.net_rx_bps ?? null,
    m.net_tx_bps ?? null,
    m.load_1 ?? null,
    m.load_5 ?? null,
    m.load_15 ?? null,
    m.uptime_seconds ?? null,
    JSON.stringify(data)
  );

  await db.prepare(`
    INSERT INTO metrics_raw(
      server_id, agent_ts, received_at, cpu_percent, memory_percent,
      disk_percent, net_rx_bps, net_tx_bps, load_1, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    server.id,
    agentTs,
    now,
    m.cpu_percent ?? null,
    m.memory_percent ?? null,
    m.disk_percent ?? null,
    m.net_rx_bps ?? null,
    m.net_tx_bps ?? null,
    m.load_1 ?? null,
    JSON.stringify(data)
  );

  await resolveAlert(`server:${server.id}:offline`, `${server.name} 已恢复上报`);
  await evaluateMetricAlerts(server, m, await getSettings());

  return c.body(null, 204);
});

app.post('/api/cron/tick', async (c) => {
  const auth = c.req.header('Authorization') || '';
  const query = new URL(c.req.url).searchParams;
  const contentType = c.req.header('content-type') || '';
  let bodySecret = '';
  if (contentType.includes('application/json')) {
    const body = await c.req.json().catch(() => null) as { cronSecret?: unknown; secret?: unknown } | null;
    bodySecret = typeof body?.cronSecret === 'string'
      ? body.cronSecret
      : typeof body?.secret === 'string'
        ? body.secret
        : '';
  }
  const provided = auth.startsWith('Bearer ')
    ? auth.slice(7)
    : query.get('cron_secret') || query.get('secret') || bodySecret;
  const sessionToken = c.req.header('Cookie')?.match(/ep_session=([^;]+)/)?.[1];
  let sessionOk = false;
  if (sessionToken) {
    sessionOk = !!await db
      .prepare('SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?')
      .get(sha256(sessionToken), Date.now());
  }
  const secretOk = config.cronSecret && provided === config.cronSecret;
  if (!secretOk && !sessionOk) return c.json({ error: '无权限' }, 401);
  return c.json(await runCronTick());
});

const admin = new Hono<{ Variables: AppVariables }>();
admin.use('*', authMiddleware);

app.post('/api/admin/login', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      username: z.string().min(1),
      password: z.string().min(1),
      totpCode: z.string().optional(),
      recoveryCode: z.string().optional(),
    })
    .safeParse(body);
  if (!parsed.success) return badRequest(c, '请输入用户名和密码');

  const user = await db
    .prepare('SELECT * FROM admins WHERE username = ?')
    .get(parsed.data.username) as any;
  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    return c.json({ error: '用户名或密码错误' }, 401);
  }

  if (user.totp_enabled) {
    const recoveryCode = parsed.data.recoveryCode?.trim();
    const totpCode = parsed.data.totpCode?.trim();

    if (recoveryCode) {
      if (!await consumeRecoveryCode(user.id, recoveryCode)) {
        return c.json({ error: '恢复码无效或已使用', code: 'totp_invalid' }, 401);
      }
    } else {
      if (!totpCode) {
        return c.json({ error: '请输入动态验证码', code: 'totp_required' }, 401);
      }
      let secret = '';
      try {
        secret = decryptSecret(user.totp_secret_enc);
      } catch {
        return c.json({ error: '两步验证配置异常，请联系管理员重置' }, 500);
      }
      if (!verifyTotp(secret, totpCode)) {
        return c.json({ error: '动态验证码错误', code: 'totp_invalid' }, 401);
      }
    }
  }

  const token = await createSession(user.id);
  setSessionCookie(c as any, token);
  return c.json({ username: user.username });
});

admin.post('/logout', async (c) => {
  const token = c.req.header('Cookie')?.match(/ep_session=([^;]+)/)?.[1];
  if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  clearSessionCookie(c as any);
  return c.json({ ok: true });
});

admin.get('/me', (c) => c.json({ username: c.get('username') }));

admin.get('/totp/status', async (c) => {
  const adminId = c.get('adminId');
  const row = await db
    .prepare('SELECT totp_enabled, totp_enabled_at FROM admins WHERE id = ?')
    .get(adminId) as { totp_enabled: number; totp_enabled_at: number | null };
  const remaining = await db
    .prepare('SELECT COUNT(*) AS count FROM totp_recovery_codes WHERE admin_id = ? AND used_at IS NULL')
    .get(adminId) as { count: number | bigint };
  return c.json({
    enabled: !!row?.totp_enabled,
    enabledAt: row?.totp_enabled_at || null,
    recoveryCodesRemaining: Number(remaining.count || 0),
  });
});

admin.post('/totp/setup', async (c) => {
  const adminId = c.get('adminId');
  const username = c.get('username');
  const existing = await db.prepare('SELECT totp_enabled FROM admins WHERE id = ?').get(adminId) as
    | { totp_enabled: number }
    | undefined;
  if (existing?.totp_enabled) return badRequest(c, '两步验证已开启，请先关闭后再重新配置');

  const secret = generateTotpSecret();
  return c.json({
    secret,
    otpauthUrl: buildOtpAuthUrl(username, secret),
  });
});

admin.post('/totp/enable', async (c) => {
  const adminId = c.get('adminId');
  const body = await c.req.json().catch(() => ({}));
  const parsed = z
    .object({ secret: z.string().min(16), code: z.string().min(6).max(8) })
    .safeParse(body);
  if (!parsed.success) return badRequest(c, '请输入密钥和 6 位动态码');

  if (!verifyTotp(parsed.data.secret, parsed.data.code)) {
    return c.json({ error: '动态验证码错误，请确认设备时间后重试' }, 400);
  }

  const encrypted = encryptSecret(parsed.data.secret);
  const now = Date.now();
  await db.prepare(`
    UPDATE admins
    SET totp_enabled = 1, totp_secret_enc = ?, totp_enabled_at = ?
    WHERE id = ?
  `).run(encrypted, now, adminId);

  const codes = generateRecoveryCodes();
  await replaceRecoveryCodes(adminId, codes);
  return c.json({ enabled: true, enabledAt: now, recoveryCodes: codes });
});

admin.post('/totp/disable', async (c) => {
  const adminId = c.get('adminId');
  const body = await c.req.json().catch(() => ({}));
  const parsed = z
    .object({
      password: z.string().min(1),
      totpCode: z.string().optional(),
      recoveryCode: z.string().optional(),
    })
    .safeParse(body);
  if (!parsed.success) return badRequest(c, '请输入密码和动态验证码');

  const user = await db.prepare('SELECT * FROM admins WHERE id = ?').get(adminId) as any;
  if (!verifyPassword(parsed.data.password, user.password_hash)) {
    return c.json({ error: '密码错误' }, 401);
  }

  const validCode = parsed.data.recoveryCode
    ? await consumeRecoveryCode(adminId, parsed.data.recoveryCode)
    : parsed.data.totpCode && user.totp_secret_enc
      ? verifyTotp(decryptSecret(user.totp_secret_enc), parsed.data.totpCode)
      : false;
  if (!validCode) return c.json({ error: '动态验证码或恢复码无效' }, 401);

  await db.prepare(`
    UPDATE admins SET totp_enabled = 0, totp_secret_enc = NULL, totp_enabled_at = NULL WHERE id = ?
  `).run(adminId);
  await db.prepare('DELETE FROM totp_recovery_codes WHERE admin_id = ?').run(adminId);
  return c.json({ enabled: false });
});

admin.post('/totp/recovery/regenerate', async (c) => {
  const adminId = c.get('adminId');
  const body = await c.req.json().catch(() => ({}));
  const parsed = z
    .object({ password: z.string().min(1), code: z.string().min(6) })
    .safeParse(body);
  if (!parsed.success) return badRequest(c, '请输入密码和当前动态码');

  const user = await db.prepare('SELECT * FROM admins WHERE id = ?').get(adminId) as any;
  if (!verifyPassword(parsed.data.password, user.password_hash)) {
    return c.json({ error: '密码错误' }, 401);
  }
  if (!user.totp_enabled || !verifyTotp(decryptSecret(user.totp_secret_enc), parsed.data.code)) {
    return c.json({ error: '动态验证码错误' }, 401);
  }

  const codes = generateRecoveryCodes();
  await replaceRecoveryCodes(adminId, codes);
  return c.json({ recoveryCodes: codes });
});

admin.get('/stats', async (c) => {
  const settings = await getSettings();
  const offlineCutoff = Date.now() - Number(settings.offlineThresholdSeconds || 180) * 1000;
  const serverTotal = Number((await db.prepare('SELECT COUNT(*) c FROM servers').get() as any).c);
  const online = Number(
    (await db
      .prepare(`SELECT COUNT(*) c FROM servers WHERE enabled=1 AND last_seen_at > ?`)
      .get(offlineCutoff) as any).c
  );
  const monitorTotal = Number((await db.prepare('SELECT COUNT(*) c FROM monitors').get() as any).c);
  const monitorEnabled = Number(
    (await db.prepare('SELECT COUNT(*) c FROM monitors WHERE enabled=1').get() as any).c
  );
  const monitorUp = Number(
    (await db
      .prepare('SELECT COUNT(*) c FROM monitors WHERE enabled=1 AND last_success=1')
      .get() as any).c
  );
  const monitorDown = Number(
    (await db
      .prepare(
        'SELECT COUNT(*) c FROM monitors WHERE enabled=1 AND last_checked_at IS NOT NULL AND last_success=0'
      )
      .get() as any).c
  );
  const avgLatencyRow = await db
    .prepare('SELECT AVG(last_latency_ms) value FROM monitors WHERE enabled=1 AND last_latency_ms IS NOT NULL')
    .get() as any;
  const activeAlerts = Number(
    (await db.prepare("SELECT COUNT(*) c FROM alert_events WHERE status='firing'").get() as any).c
  );
  return c.json({
    serverTotal,
    online,
    offline: serverTotal - online,
    monitorTotal,
    monitorEnabled,
    monitorUp,
    monitorDown,
    activeAlerts,
    avgLatency: avgLatencyRow?.value ? Math.round(Number(avgLatencyRow.value)) : null,
  });
});

admin.get('/servers', async (c) => {
  const rows = await db.prepare(`
    SELECT s.*, l.cpu_percent, l.memory_percent, l.disk_percent,
           l.net_rx_bps, l.net_tx_bps, l.load_1, l.uptime_seconds,
           l.received_at AS metrics_received_at
    FROM servers s
    LEFT JOIN metrics_latest l ON l.server_id = s.id
    ORDER BY s.created_at DESC
  `).all() as any[];
  return c.json(rows.map(publicServer));
});

admin.post('/servers', async (c) => {
  const parsed = serverCreateSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(c, parsed.error.issues[0]?.message || '参数错误');

  const id = newId();
  const token = randomToken();
  const now = Date.now();
  await db.prepare(`
    INSERT INTO servers(
      id, name, group_name, token_hash, token_prefix, notify_enabled, channel_ids_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    parsed.data.name,
    parsed.data.group_name,
    sha256(token),
    tokenPrefix(token),
    parsed.data.notifyEnabled ? 1 : 0,
    JSON.stringify(parsed.data.channelIds),
    now,
    now
  );

  const row = await db.prepare('SELECT * FROM servers WHERE id = ?').get(id);
  return c.json({ ...publicServer(row), token }, 201);
});

admin.patch('/servers/:id', async (c) => {
  const id = c.req.param('id');
  const parsed = serverUpdateSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(c, '参数错误');

  const existing = await db.prepare('SELECT * FROM servers WHERE id = ?').get(id);
  if (!existing) return c.json({ error: '服务器不存在' }, 404);

  const e = existing as any;
  await db.prepare(`
    UPDATE servers SET
      name = ?, group_name = ?, enabled = ?, public_visible = ?,
      notify_enabled = ?, channel_ids_json = ?, updated_at = ?
    WHERE id = ?
  `).run(
    parsed.data.name ?? e.name,
    parsed.data.group_name ?? e.group_name,
    parsed.data.enabled === undefined ? e.enabled : parsed.data.enabled ? 1 : 0,
    parsed.data.public_visible === undefined
      ? e.public_visible
      : parsed.data.public_visible
        ? 1
        : 0,
    parsed.data.notifyEnabled === undefined
      ? e.notify_enabled
      : parsed.data.notifyEnabled
        ? 1
        : 0,
    parsed.data.channelIds === undefined
      ? e.channel_ids_json
      : JSON.stringify(parsed.data.channelIds),
    Date.now(),
    id
  );
  return c.json(publicServer(await db.prepare('SELECT * FROM servers WHERE id = ?').get(id)));
});

admin.delete('/servers/:id', async (c) => {
  await db.prepare('DELETE FROM servers WHERE id = ?').run(c.req.param('id'));
  return c.json({ ok: true });
});

admin.post('/servers/:id/reset-token', async (c) => {
  const id = c.req.param('id');
  const exists = await db.prepare('SELECT id FROM servers WHERE id = ?').get(id);
  if (!exists) return c.json({ error: '服务器不存在' }, 404);
  const token = randomToken();
  await db.prepare(`
    UPDATE servers SET token_hash = ?, token_prefix = ?, updated_at = ? WHERE id = ?
  `).run(sha256(token), tokenPrefix(token), Date.now(), id);
  return c.json({ token });
});

admin.get('/servers/:id/metrics', async (c) => {
  const id = c.req.param('id');
  const range = rangeToMs(c.req.query('range') || '24h');
  const since = Date.now() - range;
  const points = await db.prepare(`
    SELECT received_at AS timestamp, agent_ts, cpu_percent, memory_percent,
           disk_percent, net_rx_bps, net_tx_bps, load_1
    FROM metrics_raw
    WHERE server_id = ? AND received_at >= ?
    ORDER BY received_at ASC
    LIMIT 20000
  `).all(id, since);
  return c.json(points);
});

function serviceInfoToApi(row: any) {
  if (!row) return null;
  return {
    provider: row.provider ?? '',
    billingAmount: row.billing_amount == null ? null : Number(row.billing_amount),
    billingCurrency: row.billing_currency || 'CNY',
    billingCycle: row.billing_cycle || 'monthly',
    dueAt: row.due_at == null ? null : Number(row.due_at),
    reminderDays: Number(row.reminder_days ?? 7),
    autoRenew: !!row.auto_renew,
    billingNote: row.billing_note ?? '',
    trafficQuotaBytes: row.traffic_quota_bytes == null ? null : Number(row.traffic_quota_bytes),
    trafficUsedBytes: row.traffic_used_bytes == null ? null : Number(row.traffic_used_bytes),
    trafficRxBytes: row.traffic_rx_bytes == null ? null : Number(row.traffic_rx_bytes),
    trafficTxBytes: row.traffic_tx_bytes == null ? null : Number(row.traffic_tx_bytes),
    trafficResetDay: Number(row.traffic_reset_day ?? 1),
    trafficMode: row.traffic_mode || 'both',
    trafficAlertPercent: Number(row.traffic_alert_percent ?? 85),
    trafficPeriodStart: row.traffic_period_start == null ? null : Number(row.traffic_period_start),
    trafficUpdatedAt: row.traffic_updated_at == null ? null : Number(row.traffic_updated_at),
  };
}

admin.get('/servers/:id/service-info', async (c) => {
  const id = c.req.param('id');
  const server = await db.prepare('SELECT id FROM servers WHERE id = ?').get(id);
  if (!server) return c.json({ error: '服务器不存在' }, 404);

  const row = await db.prepare('SELECT * FROM server_service_info WHERE server_id = ?').get(id);
  const latest = await db.prepare('SELECT payload_json FROM metrics_latest WHERE server_id = ?').get(id) as
    | { payload_json?: string }
    | undefined;

  let report: any = null;
  try {
    report = latest?.payload_json ? JSON.parse(latest.payload_json) : null;
  } catch {
    report = null;
  }

  return c.json({
    service: serviceInfoToApi(row),
    inventory: report?.host || null,
    disks: Array.isArray(report?.metrics?.disks) ? report.metrics.disks : [],
  });
});

admin.put('/servers/:id/service-info', async (c) => {
  const id = c.req.param('id');
  const server = await db.prepare('SELECT id, name FROM servers WHERE id = ?').get(id) as
    | { id: string; name: string }
    | undefined;
  if (!server) return c.json({ error: '服务器不存在' }, 404);

  const parsed = serviceInfoSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return badRequest(c, parsed.error.issues[0]?.message || '账单/流量参数错误');
  }
  const d = parsed.data;
  const existing = await db.prepare('SELECT * FROM server_service_info WHERE server_id = ?').get(id) as any;
  const now = Date.now();
  const pick = <T,>(next: T | undefined, oldValue: unknown, fallback: T): T | null => {
    if (next === undefined) return oldValue === undefined || oldValue === null ? fallback : oldValue as T;
    return next === null ? null : next;
  };

  const values = {
    provider: pick(d.provider, existing?.provider, null),
    billingAmount: pick(d.billingAmount, existing?.billing_amount, null),
    billingCurrency: d.billingCurrency ?? existing?.billing_currency ?? 'CNY',
    billingCycle: d.billingCycle ?? existing?.billing_cycle ?? 'monthly',
    dueAt: pick(d.dueAt, existing?.due_at, null),
    reminderDays: d.reminderDays ?? Number(existing?.reminder_days ?? 7),
    autoRenew: d.autoRenew === undefined ? Number(existing?.auto_renew ?? 0) : (d.autoRenew ? 1 : 0),
    billingNote: pick(d.billingNote, existing?.billing_note, null),
    trafficQuotaBytes: pick(d.trafficQuotaBytes, existing?.traffic_quota_bytes, null),
    trafficUsedBytes: pick(d.trafficUsedBytes, existing?.traffic_used_bytes, null),
    trafficRxBytes: pick(d.trafficRxBytes, existing?.traffic_rx_bytes, null),
    trafficTxBytes: pick(d.trafficTxBytes, existing?.traffic_tx_bytes, null),
    trafficResetDay: d.trafficResetDay ?? Number(existing?.traffic_reset_day ?? 1),
    trafficMode: d.trafficMode ?? existing?.traffic_mode ?? 'both',
    trafficAlertPercent: d.trafficAlertPercent ?? Number(existing?.traffic_alert_percent ?? 85),
    trafficPeriodStart: d.trafficPeriodStart === undefined
      ? (existing?.traffic_period_start ?? (d.trafficQuotaBytes != null ? now : null))
      : d.trafficPeriodStart,
    trafficUpdatedAt: d.trafficUsedBytes !== undefined || d.trafficRxBytes !== undefined || d.trafficTxBytes !== undefined
      ? now
      : (existing?.traffic_updated_at ?? null),
  };

  await db.prepare(`
    INSERT INTO server_service_info(
      server_id, provider, billing_amount, billing_currency, billing_cycle, due_at,
      reminder_days, auto_renew, billing_note, traffic_quota_bytes, traffic_used_bytes,
      traffic_rx_bytes, traffic_tx_bytes, traffic_reset_day, traffic_mode,
      traffic_alert_percent, traffic_period_start, traffic_updated_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(server_id) DO UPDATE SET
      provider=excluded.provider,
      billing_amount=excluded.billing_amount,
      billing_currency=excluded.billing_currency,
      billing_cycle=excluded.billing_cycle,
      due_at=excluded.due_at,
      reminder_days=excluded.reminder_days,
      auto_renew=excluded.auto_renew,
      billing_note=excluded.billing_note,
      traffic_quota_bytes=excluded.traffic_quota_bytes,
      traffic_used_bytes=excluded.traffic_used_bytes,
      traffic_rx_bytes=excluded.traffic_rx_bytes,
      traffic_tx_bytes=excluded.traffic_tx_bytes,
      traffic_reset_day=excluded.traffic_reset_day,
      traffic_mode=excluded.traffic_mode,
      traffic_alert_percent=excluded.traffic_alert_percent,
      traffic_period_start=excluded.traffic_period_start,
      traffic_updated_at=excluded.traffic_updated_at,
      updated_at=excluded.updated_at
  `).run(
    id,
    values.provider,
    values.billingAmount,
    values.billingCurrency,
    values.billingCycle,
    values.dueAt,
    values.reminderDays,
    values.autoRenew,
    values.billingNote,
    values.trafficQuotaBytes,
    values.trafficUsedBytes,
    values.trafficRxBytes,
    values.trafficTxBytes,
    values.trafficResetDay,
    values.trafficMode,
    values.trafficAlertPercent,
    values.trafficPeriodStart,
    values.trafficUpdatedAt,
    existing?.created_at ?? now,
    now
  );

  const row = await db.prepare('SELECT * FROM server_service_info WHERE server_id = ?').get(id) as any;
  await evaluateServiceInfo({ ...row, name: server.name }, now);
  return c.json({ service: serviceInfoToApi(row) });
});

function domainAssetToApi(row: any) {
  return {
    id: row.id,
    domain: row.domain,
    registrar: row.registrar ?? '',
    registrarExpiresAt: row.registrar_expires_at == null ? null : Number(row.registrar_expires_at),
    renewalAmount: row.renewal_amount == null ? null : Number(row.renewal_amount),
    renewalCurrency: row.renewal_currency || 'CNY',
    renewalCycle: row.renewal_cycle || 'yearly',
    autoRenew: !!row.auto_renew,
    reminderDays: Number(row.reminder_days ?? 30),
    certExpiresAt: row.cert_expires_at == null ? null : Number(row.cert_expires_at),
    certIssuer: row.cert_issuer ?? '',
    certSource: row.cert_source || 'manual',
    monitorId: row.monitor_id ?? null,
    note: row.note ?? '',
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

admin.get('/domains', async (c) => {
  const monitorId = c.req.query('monitorId');
  const rows = monitorId
    ? await db.prepare('SELECT * FROM domain_assets WHERE monitor_id = ? ORDER BY domain ASC').all(monitorId)
    : await db.prepare('SELECT * FROM domain_assets ORDER BY updated_at DESC').all();
  return c.json((rows as any[]).map(domainAssetToApi));
});

admin.post('/domains', async (c) => {
  const parsed = domainAssetSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(c, parsed.error.issues[0]?.message || '域名资产参数错误');
  const d = parsed.data;

  if (d.monitorId) {
    const monitor = await db.prepare('SELECT id FROM monitors WHERE id = ?').get(d.monitorId);
    if (!monitor) return c.json({ error: '关联的 HTTP 监控不存在' }, 400);
  }

  const id = newId();
  const now = Date.now();
  const domain = d.domain.toLowerCase();
  await db.prepare(`
    INSERT INTO domain_assets(
      id, domain, registrar, registrar_expires_at, renewal_amount, renewal_currency,
      renewal_cycle, auto_renew, reminder_days, cert_expires_at, cert_issuer,
      cert_source, monitor_id, note, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?)
  `).run(
    id,
    domain,
    d.registrar ?? null,
    d.registrarExpiresAt ?? null,
    d.renewalAmount ?? null,
    d.renewalCurrency ?? 'CNY',
    d.renewalCycle ?? 'yearly',
    d.autoRenew ? 1 : 0,
    d.reminderDays ?? 30,
    d.certExpiresAt ?? null,
    d.certIssuer ?? null,
    d.monitorId ?? null,
    d.note ?? null,
    now,
    now
  );

  const row = await db.prepare('SELECT * FROM domain_assets WHERE id = ?').get(id) as any;
  await evaluateDomainAsset(row, now);
  return c.json(domainAssetToApi(row), 201);
});

admin.put('/domains/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await db.prepare('SELECT * FROM domain_assets WHERE id = ?').get(id) as any;
  if (!existing) return c.json({ error: '域名资产不存在' }, 404);

  const parsed = domainAssetSchema.partial().safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(c, parsed.error.issues[0]?.message || '域名资产参数错误');
  const d = parsed.data;

  const monitorId = d.monitorId === undefined ? existing.monitor_id : d.monitorId;
  if (monitorId) {
    const monitor = await db.prepare('SELECT id FROM monitors WHERE id = ?').get(monitorId);
    if (!monitor) return c.json({ error: '关联的 HTTP 监控不存在' }, 400);
  }

  const pick = <T,>(next: T | undefined, oldValue: unknown, fallback: T): T | null => {
    if (next === undefined) return oldValue === undefined || oldValue === null ? fallback : oldValue as T;
    return next === null ? null : next;
  };

  const now = Date.now();
  const domain = d.domain === undefined ? existing.domain : d.domain.toLowerCase();
  const values = {
    domain,
    registrar: pick(d.registrar, existing.registrar, null),
    registrarExpiresAt: pick(d.registrarExpiresAt, existing.registrar_expires_at, null),
    renewalAmount: pick(d.renewalAmount, existing.renewal_amount, null),
    renewalCurrency: d.renewalCurrency ?? existing.renewal_currency ?? 'CNY',
    renewalCycle: d.renewalCycle ?? existing.renewal_cycle ?? 'yearly',
    autoRenew: d.autoRenew === undefined ? Number(existing.auto_renew ?? 0) : (d.autoRenew ? 1 : 0),
    reminderDays: d.reminderDays ?? Number(existing.reminder_days ?? 30),
    certExpiresAt: pick(d.certExpiresAt, existing.cert_expires_at, null),
    certIssuer: pick(d.certIssuer, existing.cert_issuer, null),
    monitorId,
    note: pick(d.note, existing.note, null),
  };

  await db.prepare(`
    UPDATE domain_assets SET
      domain = ?, registrar = ?, registrar_expires_at = ?, renewal_amount = ?,
      renewal_currency = ?, renewal_cycle = ?, auto_renew = ?, reminder_days = ?,
      cert_expires_at = ?, cert_issuer = ?, monitor_id = ?, note = ?, updated_at = ?
    WHERE id = ?
  `).run(
    values.domain,
    values.registrar,
    values.registrarExpiresAt,
    values.renewalAmount,
    values.renewalCurrency,
    values.renewalCycle,
    values.autoRenew,
    values.reminderDays,
    values.certExpiresAt,
    values.certIssuer,
    values.monitorId,
    values.note,
    now,
    id
  );

  const row = await db.prepare('SELECT * FROM domain_assets WHERE id = ?').get(id) as any;
  await evaluateDomainAsset(row, now);
  return c.json(domainAssetToApi(row));
});

admin.delete('/domains/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await db.prepare('SELECT id FROM domain_assets WHERE id = ?').get(id);
  if (!existing) return c.json({ error: '域名资产不存在' }, 404);

  await db.prepare('DELETE FROM domain_assets WHERE id = ?').run(id);
  await Promise.all([
    resolveAlert(`domain:${id}:domain_due`),
    resolveAlert(`domain:${id}:domain_overdue`),
    resolveAlert(`domain:${id}:cert_due`),
    resolveAlert(`domain:${id}:cert_expired`),
  ]);
  return c.json({ ok: true });
});

admin.get('/monitors', async (c) => {
  const rows = await db.prepare('SELECT * FROM monitors ORDER BY created_at DESC').all();
  return c.json((rows as any[]).map(monitorToApi));
});

admin.get('/monitors/stats', async (c) => {
  const range = rangeToMs(c.req.query('range') || '24h');
  const heartbeatLimit = Math.min(Number(c.req.query('heartbeats') || 40), 120);
  const monitors = await db.prepare('SELECT id FROM monitors').all() as { id: string }[];
  const stats = await Promise.all(
    monitors.map(async (m) => [m.id, await monitorStats(m.id, range, heartbeatLimit)] as const)
  );
  return c.json(Object.fromEntries(stats));
});

admin.post('/monitors', async (c) => {
  const parsed = monitorSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(c, parsed.error.issues[0]?.message || '参数错误');
  const d = parsed.data;
  const id = newId();
  const now = Date.now();
  await db.prepare(`
    INSERT INTO monitors(
      id, name, url, method, interval_seconds, timeout_ms, expected_status,
      keyword, failure_threshold, enabled, group_name, notify_enabled, channel_ids_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    d.name,
    d.url,
    d.method,
    d.interval_seconds,
    d.timeout_ms,
    d.expected_status,
    d.keyword || null,
    d.failure_threshold,
    d.enabled ? 1 : 0,
    d.group_name,
    d.notifyEnabled ? 1 : 0,
    JSON.stringify(d.channelIds),
    now,
    now
  );
  return c.json(monitorToApi(await db.prepare('SELECT * FROM monitors WHERE id = ?').get(id)), 201);
});

admin.patch('/monitors/:id', async (c) => {
  const id = c.req.param('id');
  const parsed = monitorSchema.partial().safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(c, '参数错误');
  const e = await db.prepare('SELECT * FROM monitors WHERE id = ?').get(id) as any;
  if (!e) return c.json({ error: '监控不存在' }, 404);
  const d = parsed.data;
  await db.prepare(`
    UPDATE monitors SET
      name=?, url=?, method=?, interval_seconds=?, timeout_ms=?, expected_status=?,
      keyword=?, failure_threshold=?, enabled=?, group_name=?, notify_enabled=?,
      channel_ids_json=?, updated_at=?
    WHERE id=?
  `).run(
    d.name ?? e.name,
    d.url ?? e.url,
    d.method ?? e.method,
    d.interval_seconds ?? e.interval_seconds,
    d.timeout_ms ?? e.timeout_ms,
    d.expected_status ?? e.expected_status,
    d.keyword === undefined ? e.keyword : d.keyword || null,
    d.failure_threshold ?? e.failure_threshold,
    d.enabled === undefined ? e.enabled : d.enabled ? 1 : 0,
    d.group_name ?? e.group_name,
    d.notifyEnabled === undefined ? e.notify_enabled : d.notifyEnabled ? 1 : 0,
    d.channelIds === undefined ? e.channel_ids_json : JSON.stringify(d.channelIds),
    Date.now(),
    id
  );
  return c.json(monitorToApi(await db.prepare('SELECT * FROM monitors WHERE id = ?').get(id)));
});

admin.delete('/monitors/:id', async (c) => {
  await db.prepare('DELETE FROM monitors WHERE id = ?').run(c.req.param('id'));
  return c.json({ ok: true });
});

admin.get('/monitors/:id/results', async (c) => {
  const limit = Math.min(Number(c.req.query('limit') || 200), 1000);
  const rows = await db.prepare(`
    SELECT * FROM check_results
    WHERE monitor_id = ?
    ORDER BY checked_at DESC
    LIMIT ?
  `).all(c.req.param('id'), limit);
  return c.json(rows.reverse());
});

admin.get('/monitors/:id/stats', async (c) => {
  const id = c.req.param('id');
  const exists = await db.prepare('SELECT id FROM monitors WHERE id = ?').get(id);
  if (!exists) return c.json({ error: '监控不存在' }, 404);
  const range = rangeToMs(c.req.query('range') || '24h');
  return c.json(await monitorStats(id, range, 80));
});

admin.post('/monitors/:id/check', async (c) => {
  const id = c.req.param('id');
  const monitor = await db.prepare('SELECT * FROM monitors WHERE id = ?').get(id) as any;
  if (!monitor) return c.json({ error: '监控不存在' }, 404);
  const settings = await getSettings();
  const result = await checkHttpMonitor(
    monitor,
    Number(monitor.failure_threshold || settings.httpFailureThreshold || 3)
  );
  const updated = await db.prepare('SELECT * FROM monitors WHERE id = ?').get(id);
  return c.json({ result, monitor: updated });
});

admin.get('/alerts', async (c) => {
  const status = c.req.query('status');
  const limit = Math.min(Number(c.req.query('limit') || 200), 1000);
  const rows = status
    ? await db
        .prepare('SELECT * FROM alert_events WHERE status = ? ORDER BY started_at DESC LIMIT ?')
        .all(status, limit)
    : await db
        .prepare('SELECT * FROM alert_events ORDER BY started_at DESC LIMIT ?')
        .all(limit);
  return c.json(rows);
});

admin.post('/alerts/:id/resolve', async (c) => {
  const alert = await db.prepare('SELECT * FROM alert_events WHERE id = ?').get(c.req.param('id')) as any;
  if (!alert) return c.json({ error: '告警不存在' }, 404);
  await resolveAlert(alert.dedupe_key, '管理员手动标记恢复');
  return c.json({ ok: true });
});

admin.get('/channels', async (c) => {
  const rows = await db.prepare('SELECT * FROM notification_channels ORDER BY created_at DESC').all() as any[];
  return c.json(rows.map(channelToApi));
});

admin.post('/channels', async (c) => {
  const parsed = channelSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(c, parsed.error.issues[0]?.message || '参数错误');
  const d = parsed.data;
  const id = newId();
  const now = Date.now();
  await db.prepare(`
    INSERT INTO notification_channels(
      id, type, name, config_json, enabled, events_json, severities_json,
      server_ids_json, monitor_ids_json, notify_recovery, timeout_ms, retry_count,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    d.type,
    d.name,
    JSON.stringify(d.config),
    d.enabled ? 1 : 0,
    JSON.stringify(d.events),
    JSON.stringify(d.severities),
    JSON.stringify(d.serverIds),
    JSON.stringify(d.monitorIds),
    d.notifyRecovery ? 1 : 0,
    d.timeoutMs,
    d.retryCount,
    now,
    now
  );
  const row = await db.prepare('SELECT * FROM notification_channels WHERE id = ?').get(id);
  return c.json(channelToApi(row as any), 201);
});

admin.patch('/channels/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await db.prepare('SELECT * FROM notification_channels WHERE id = ?').get(id) as any;
  if (!existing) return c.json({ error: '渠道不存在' }, 404);

  const parsed = channelSchema.partial().safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return badRequest(c, parsed.error.issues[0]?.message || '参数错误');
  const d = parsed.data;

  const oldConfig = JSON.parse(existing.config_json || '{}');
  const config = d.config
    ? mergeChannelConfig(oldConfig, d.config)
    : oldConfig;

  await db.prepare(`
    UPDATE notification_channels SET
      type = ?, name = ?, config_json = ?, enabled = ?, events_json = ?,
      severities_json = ?, server_ids_json = ?, monitor_ids_json = ?,
      notify_recovery = ?, timeout_ms = ?, retry_count = ?, updated_at = ?
    WHERE id = ?
  `).run(
    d.type ?? existing.type,
    d.name ?? existing.name,
    JSON.stringify(config),
    d.enabled === undefined ? existing.enabled : d.enabled ? 1 : 0,
    JSON.stringify(d.events ?? JSON.parse(existing.events_json || '[]')),
    JSON.stringify(d.severities ?? JSON.parse(existing.severities_json || '[]')),
    JSON.stringify(d.serverIds ?? JSON.parse(existing.server_ids_json || '[]')),
    JSON.stringify(d.monitorIds ?? JSON.parse(existing.monitor_ids_json || '[]')),
    d.notifyRecovery === undefined
      ? existing.notify_recovery
      : d.notifyRecovery
        ? 1
        : 0,
    d.timeoutMs ?? existing.timeout_ms,
    d.retryCount ?? existing.retry_count,
    Date.now(),
    id
  );

  const row = await db.prepare('SELECT * FROM notification_channels WHERE id = ?').get(id);
  return c.json(channelToApi(row as any));
});

admin.delete('/channels/:id', async (c) => {
  await db.prepare('DELETE FROM notification_channels WHERE id = ?').run(c.req.param('id'));
  return c.json({ ok: true });
});

admin.post('/channels/:id/test', async (c) => {
  const row = await db.prepare('SELECT * FROM notification_channels WHERE id = ?').get(c.req.param('id')) as any;
  if (!row) return c.json({ error: '渠道不存在' }, 404);
  try {
    const result = await sendChannelTest(row);
    return c.json({
      ok: true,
      result: result.response,
      attempts: result.attempts,
      durationMs: result.durationMs,
    });
  } catch (error) {
    return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 502);
  }
});

admin.get('/deliveries/stats', async (c) => {
  const hours = Math.min(Math.max(Number(c.req.query('hours') || 24), 1), 24 * 30);
  const since = Date.now() - hours * 3600_000;

  const summary = await db.prepare(`
    SELECT
      COUNT(*) AS attempts,
      COALESCE(SUM(success), 0) AS success,
      COALESCE(AVG(duration_ms), 0) AS avg_duration
    FROM notification_deliveries
    WHERE created_at >= ?
  `).get(since) as any;

  const byChannelRows = await db.prepare(`
    SELECT
      channel_id,
      COUNT(*) AS attempts,
      COALESCE(SUM(success), 0) AS success,
      COALESCE(AVG(duration_ms), 0) AS avg_duration
    FROM notification_deliveries
    WHERE created_at >= ?
    GROUP BY channel_id
  `).all(since) as any[];

  const attempts = Number(summary.attempts || 0);
  const success = Number(summary.success || 0);
  return c.json({
    hours,
    attempts,
    success,
    failed: attempts - success,
    successRate: attempts ? Number(((success / attempts) * 100).toFixed(1)) : null,
    avgDurationMs: summary.avg_duration ? Math.round(Number(summary.avg_duration)) : null,
    channels: Object.fromEntries(byChannelRows.map((row) => [row.channel_id, {
      attempts: Number(row.attempts || 0),
      success: Number(row.success || 0),
      successRate: Number(row.attempts)
        ? Number(((Number(row.success) / Number(row.attempts)) * 100).toFixed(1))
        : null,
      avgDurationMs: row.avg_duration ? Math.round(Number(row.avg_duration)) : null,
    }])),
  });
});

admin.get('/deliveries', async (c) => {
  const channelId = c.req.query('channelId');
  const alertId = c.req.query('alertId');
  const limit = Math.min(Number(c.req.query('limit') || 80), 200);
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (channelId) {
    conditions.push('d.channel_id = ?');
    params.push(channelId);
  }
  if (alertId) {
    conditions.push('d.alert_id = ?');
    params.push(alertId);
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = await db.prepare(`
    SELECT d.*, ch.name AS channel_name, ch.type AS channel_type
    FROM notification_deliveries d
    LEFT JOIN notification_channels ch ON ch.id = d.channel_id
    ${where}
    ORDER BY d.id DESC
    LIMIT ?
  `).all(...params, limit);
  return c.json(rows);
});

admin.get('/settings', async (c) => c.json(await getSettings()));

admin.put('/settings', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  if (!body || typeof body !== 'object') return badRequest(c, '设置格式错误');
  const allowedKeys = new Set(Object.keys(await getSettings()));
  const patch = Object.fromEntries(
    Object.entries(body as Record<string, unknown>).filter(([key]) => allowedKeys.has(key))
  );
  return c.json(await updateSettings(patch));
});

admin.get('/mcp/scopes', (c) => c.json({ scopes: MCP_SCOPES }));

admin.get('/mcp/tokens', async (c) => {
  const rows = await db.prepare(`
    SELECT id, name, token_prefix, scopes_json, enabled, last_used_at, created_at, updated_at, revoked_at
    FROM mcp_tokens
    ORDER BY created_at DESC
  `).all() as any[];
  return c.json(rows.map((row) => ({
    ...row,
    scopes: parseJsonArray(row.scopes_json),
  })));
});

admin.post('/mcp/tokens', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = z.object({
    name: z.string().min(1).max(64),
    scopes: z.array(z.string().max(64)).default([]),
  }).safeParse(body);
  if (!parsed.success) return badRequest(c, parsed.error.issues[0]?.message || '参数错误');

  const validScopes = new Set<string>(MCP_SCOPES.map((item) => item.scope));
  const scopes = [...new Set(parsed.data.scopes)].filter((scope) => validScopes.has(scope));
  const id = newId();
  const token = randomToken('epmcp');
  const now = Date.now();
  await db.prepare(`
    INSERT INTO mcp_tokens(
      id, name, token_hash, token_prefix, scopes_json, enabled, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
  `).run(id, parsed.data.name, sha256(token), tokenPrefix(token), JSON.stringify(scopes), now, now);

  return c.json({
    id,
    name: parsed.data.name,
    token,
    tokenPrefix: tokenPrefix(token),
    scopes,
    createdAt: now,
  }, 201);
});

admin.patch('/mcp/tokens/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await db.prepare('SELECT * FROM mcp_tokens WHERE id = ?').get(id) as any;
  if (!existing) return c.json({ error: 'Token 不存在' }, 404);

  const body = await c.req.json().catch(() => ({}));
  const parsed = z.object({
    name: z.string().min(1).max(64).optional(),
    enabled: z.boolean().optional(),
    scopes: z.array(z.string().max(64)).optional(),
  }).safeParse(body);
  if (!parsed.success) return badRequest(c, '参数错误');

  const validScopes = new Set<string>(MCP_SCOPES.map((item) => item.scope));
  const scopes = parsed.data.scopes
    ? JSON.stringify([...new Set(parsed.data.scopes)].filter((scope) => validScopes.has(scope)))
    : existing.scopes_json;
  const enabled = parsed.data.enabled === undefined
    ? existing.enabled
    : parsed.data.enabled ? 1 : 0;

  await db.prepare(`
    UPDATE mcp_tokens
    SET name = ?, scopes_json = ?, enabled = ?, revoked_at = NULL, updated_at = ?
    WHERE id = ?
  `).run(parsed.data.name ?? existing.name, scopes, enabled, Date.now(), id);

  return c.json({ ok: true });
});

admin.delete('/mcp/tokens/:id', async (c) => {
  const id = c.req.param('id');
  await db.prepare(`
    UPDATE mcp_tokens SET enabled = 0, revoked_at = ?, updated_at = ? WHERE id = ?
  `).run(Date.now(), Date.now(), id);
  return c.json({ ok: true });
});

app.all('/mcp', handleMcpRequest);

app.route('/api/admin', admin);

app.onError((err, c) => {
  console.error('[edgeprobe]', err);
  return c.json({ error: err instanceof Error ? err.message : '服务器内部错误' }, 500);
});
