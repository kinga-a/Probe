import type { Context } from 'hono';
import { db, getSettings, updateSettings } from './db.js';
import { newId, randomToken, sha256, tokenPrefix } from './crypto.js';
import { channelToApi, mergeChannelConfig, sendChannelTest } from './notify.js';
import { checkHttpMonitor } from './cron.js';
import { resolveAlert } from './alerts.js';

export const MCP_SCOPES = [
  { group: '总览', scope: 'dashboard:read', label: '读取总览统计' },
  { group: 'Agent / 服务器', scope: 'server:read', label: '查看服务器、指标和 Token' },
  { group: 'Agent / 服务器', scope: 'server:write', label: '新增、编辑、删除服务器和重置 Token' },
  { group: 'HTTP 拨测', scope: 'monitor:read', label: '查看监控、检测记录和统计' },
  { group: 'HTTP 拨测', scope: 'monitor:write', label: '新增、编辑、删除和立即检测监控' },
  { group: '通知渠道', scope: 'channel:read', label: '查看通知渠道和投递记录' },
  { group: '通知渠道', scope: 'channel:write', label: '新增、编辑、删除和测试通知渠道' },
  { group: '告警中心', scope: 'alert:read', label: '查看告警事件' },
  { group: '告警中心', scope: 'alert:write', label: '恢复告警' },
  { group: '系统设置', scope: 'settings:read', label: '查看系统设置' },
  { group: '系统设置', scope: 'settings:write', label: '修改系统设置' },
] as const;

type ToolContext = {
  tokenId: string;
  scopes: string[];
};

type ToolDefinition = {
  name: string;
  description: string;
  scope: string;
  inputSchema: Record<string, unknown>;
  handler: (args: any, ctx: ToolContext) => Promise<unknown> | unknown;
};

function jsonArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function publicServer(row: any) {
  if (!row) return null;
  const { token_hash, channel_ids_json, ...safe } = row;
  return {
    ...safe,
    notifyEnabled: row.notify_enabled == null ? true : row.notify_enabled === 1,
    channelIds: jsonArray(channel_ids_json),
  };
}

function monitorApi(row: any) {
  if (!row) return null;
  const { channel_ids_json, ...safe } = row;
  return {
    ...safe,
    notifyEnabled: row.notify_enabled == null ? true : row.notify_enabled === 1,
    channelIds: jsonArray(channel_ids_json),
  };
}

function rangeMs(range = '24h'): number {
  switch (range) {
    case '1h': return 3600_000;
    case '6h': return 6 * 3600_000;
    case '7d': return 7 * 86400_000;
    case '24h':
    default: return 24 * 3600_000;
  }
}

function requireRow(row: unknown, message: string) {
  if (!row) throw new Error(message);
  return row as any;
}

async function monitorStats(id: string, range: string) {
  const since = Date.now() - rangeMs(range);
  const agg = await db.prepare(`
    SELECT COUNT(*) total, COALESCE(SUM(success),0) success,
           AVG(latency_ms) avgLatency, MIN(latency_ms) minLatency, MAX(latency_ms) maxLatency
    FROM check_results WHERE monitor_id=? AND checked_at>=?
  `).get(id, since) as any;
  const total = Number(agg.total || 0);
  const success = Number(agg.success || 0);
  return {
    total,
    success,
    failed: total - success,
    uptime: total ? Number(((success / total) * 100).toFixed(2)) : null,
    avgLatency: agg.avgLatency ? Math.round(Number(agg.avgLatency)) : null,
    minLatency: agg.minLatency != null ? Number(agg.minLatency) : null,
    maxLatency: agg.maxLatency != null ? Number(agg.maxLatency) : null,
  };
}

const idSchema = { type: 'string', description: '资源 ID' };
const nameSchema = { type: 'string', description: '名称' };

const tools: ToolDefinition[] = [
  {
    name: 'get_dashboard_stats',
    description: '获取 EdgeProbe 总览 KPI：服务器、HTTP 监控、活动告警和平均延迟。',
    scope: 'dashboard:read',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async () => {
      const settings = await getSettings();
      const cutoff = Date.now() - Number(settings.offlineThresholdSeconds || 180) * 1000;
      const serverTotal = Number((await db.prepare('SELECT COUNT(*) c FROM servers').get() as any).c);
      const online = Number((await db.prepare('SELECT COUNT(*) c FROM servers WHERE enabled=1 AND last_seen_at>?').get(cutoff) as any).c);
      const monitorTotal = Number((await db.prepare('SELECT COUNT(*) c FROM monitors').get() as any).c);
      const monitorEnabled = Number((await db.prepare('SELECT COUNT(*) c FROM monitors WHERE enabled=1').get() as any).c);
      const monitorUp = Number((await db.prepare('SELECT COUNT(*) c FROM monitors WHERE enabled=1 AND last_success=1').get() as any).c);
      const monitorDown = Number((await db.prepare('SELECT COUNT(*) c FROM monitors WHERE enabled=1 AND last_success=0').get() as any).c);
      const activeAlerts = Number((await db.prepare("SELECT COUNT(*) c FROM alert_events WHERE status='firing'").get() as any).c);
      const latency = await db.prepare('SELECT AVG(last_latency_ms) v FROM monitors WHERE enabled=1 AND last_latency_ms IS NOT NULL').get() as any;
      return { serverTotal, online, offline: serverTotal - online, monitorTotal, monitorEnabled, monitorUp, monitorDown, activeAlerts, avgLatency: latency?.v ? Math.round(Number(latency.v)) : null };
    },
  },

  {
    name: 'list_servers',
    description: '列出所有 Agent/服务器及其最新状态。',
    scope: 'server:read',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async () => (await db.prepare('SELECT * FROM servers ORDER BY created_at DESC').all() as any[]).map(publicServer),
  },
  {
    name: 'get_server_metrics',
    description: '获取指定服务器的原始指标点，range 支持 1h、6h、24h、7d。',
    scope: 'server:read',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: { id: idSchema, range: { type: 'string', enum: ['1h', '6h', '24h', '7d'] } },
      additionalProperties: false,
    },
    handler: async ({ id, range = '24h' }) => {
      requireRow(await db.prepare('SELECT id FROM servers WHERE id=?').get(id), '服务器不存在');
      return await db.prepare(`
        SELECT received_at timestamp, agent_ts, cpu_percent, memory_percent, disk_percent,
               net_rx_bps, net_tx_bps, load_1
        FROM metrics_raw WHERE server_id=? AND received_at>=?
        ORDER BY received_at ASC LIMIT 20000
      `).all(id, Date.now() - rangeMs(range));
    },
  },
  {
    name: 'create_server',
    description: '创建 Agent/服务器并返回一次性上报 Token。',
    scope: 'server:write',
    inputSchema: {
      type: 'object', required: ['name'],
      properties: {
        name: nameSchema, group_name: { type: 'string' },
        notifyEnabled: { type: 'boolean' }, channelIds: { type: 'array', items: { type: 'string' } },
      },
      additionalProperties: false,
    },
    handler: async ({ name, group_name = 'default', notifyEnabled = true, channelIds = [] }) => {
      const id = newId(); const token = randomToken(); const now = Date.now();
      await db.prepare(`
        INSERT INTO servers(id,name,group_name,token_hash,token_prefix,enabled,notify_enabled,channel_ids_json,created_at,updated_at)
        VALUES (?,?,?,?,?,1,?,?,?,?)
      `).run(id, name, group_name, sha256(token), tokenPrefix(token), notifyEnabled ? 1 : 0, JSON.stringify(channelIds), now, now);
      return { ...publicServer(await db.prepare('SELECT * FROM servers WHERE id=?').get(id)), token };
    },
  },
  {
    name: 'update_server',
    description: '编辑服务器名称、分组、启用状态或通知范围。',
    scope: 'server:write',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: {
        id: idSchema, name: nameSchema, group_name: { type: 'string' }, enabled: { type: 'boolean' },
        notifyEnabled: { type: 'boolean' }, channelIds: { type: 'array', items: { type: 'string' } },
      },
      additionalProperties: false,
    },
    handler: async (args) => {
      const e = requireRow(await db.prepare('SELECT * FROM servers WHERE id=?').get(args.id), '服务器不存在');
      await db.prepare(`
        UPDATE servers SET name=?, group_name=?, enabled=?, notify_enabled=?, channel_ids_json=?, updated_at=? WHERE id=?
      `).run(
        args.name ?? e.name,
        args.group_name ?? e.group_name,
        args.enabled === undefined ? e.enabled : args.enabled ? 1 : 0,
        args.notifyEnabled === undefined ? e.notify_enabled : args.notifyEnabled ? 1 : 0,
        args.channelIds === undefined ? e.channel_ids_json : JSON.stringify(args.channelIds),
        Date.now(), args.id
      );
      return publicServer(await db.prepare('SELECT * FROM servers WHERE id=?').get(args.id));
    },
  },
  {
    name: 'delete_server',
    description: '删除服务器及其指标数据。',
    scope: 'server:write',
    inputSchema: { type: 'object', required: ['id'], properties: { id: idSchema }, additionalProperties: false },
    handler: async ({ id }) => {
      await db.prepare('DELETE FROM servers WHERE id=?').run(id);
      return { ok: true };
    },
  },
  {
    name: 'reset_server_token',
    description: '重置 Agent 上报 Token，旧 Token 立即失效。',
    scope: 'server:write',
    inputSchema: { type: 'object', required: ['id'], properties: { id: idSchema }, additionalProperties: false },
    handler: async ({ id }) => {
      requireRow(await db.prepare('SELECT id FROM servers WHERE id=?').get(id), '服务器不存在');
      const token = randomToken();
      await db.prepare('UPDATE servers SET token_hash=?, token_prefix=?, updated_at=? WHERE id=?')
        .run(sha256(token), tokenPrefix(token), Date.now(), id);
      return { token };
    },
  },

  {
    name: 'list_monitors',
    description: '列出 HTTP/HTTPS 拨测监控。',
    scope: 'monitor:read',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async () => (await db.prepare('SELECT * FROM monitors ORDER BY created_at DESC').all() as any[]).map(monitorApi),
  },
  {
    name: 'get_monitor_stats',
    description: '获取单个 HTTP 监控在指定时间范围内的可用率和延迟统计。',
    scope: 'monitor:read',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: { id: idSchema, range: { type: 'string', enum: ['1h', '6h', '24h'] } },
      additionalProperties: false,
    },
    handler: async ({ id, range = '24h' }) => {
      requireRow(await db.prepare('SELECT id FROM monitors WHERE id=?').get(id), '监控不存在');
      return await monitorStats(id, range);
    },
  },
  {
    name: 'list_monitor_results',
    description: '获取 HTTP 监控最近检测记录。',
    scope: 'monitor:read',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: { id: idSchema, limit: { type: 'number', minimum: 1, maximum: 1000 } },
      additionalProperties: false,
    },
    handler: async ({ id, limit = 200 }) => {
      requireRow(await db.prepare('SELECT id FROM monitors WHERE id=?').get(id), '监控不存在');
      const rows = await db.prepare('SELECT * FROM check_results WHERE monitor_id=? ORDER BY checked_at DESC LIMIT ?')
        .all(id, Math.min(limit, 1000));
      return rows.reverse();
    },
  },
  {
    name: 'create_monitor',
    description: '创建 HTTP/HTTPS 拨测监控。',
    scope: 'monitor:write',
    inputSchema: {
      type: 'object', required: ['name', 'url'],
      properties: {
        name: nameSchema, url: { type: 'string' }, method: { type: 'string', enum: ['GET', 'HEAD'] },
        interval_seconds: { type: 'number', minimum: 30, maximum: 3600 },
        timeout_ms: { type: 'number', minimum: 1000, maximum: 30000 },
        expected_status: { type: 'string' }, keyword: { type: ['string', 'null'] },
        failure_threshold: { type: 'number', minimum: 1, maximum: 20 }, enabled: { type: 'boolean' },
        group_name: { type: 'string' }, notifyEnabled: { type: 'boolean' },
        channelIds: { type: 'array', items: { type: 'string' } },
      },
      additionalProperties: false,
    },
    handler: async (d) => {
      const id = newId(); const now = Date.now();
      await db.prepare(`
        INSERT INTO monitors(id,name,url,method,interval_seconds,timeout_ms,expected_status,keyword,
          failure_threshold,enabled,group_name,notify_enabled,channel_ids_json,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(
        id, d.name, d.url, d.method ?? 'GET', d.interval_seconds ?? 60, d.timeout_ms ?? 10000,
        d.expected_status ?? '200-399', d.keyword || null, d.failure_threshold ?? 3,
        d.enabled === false ? 0 : 1, d.group_name ?? 'default', d.notifyEnabled === false ? 0 : 1,
        JSON.stringify(d.channelIds ?? []), now, now
      );
      return monitorApi(await db.prepare('SELECT * FROM monitors WHERE id=?').get(id));
    },
  },
  {
    name: 'update_monitor',
    description: '编辑 HTTP 监控配置、分组、启用状态或通知范围。',
    scope: 'monitor:write',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: {
        id: idSchema, name: nameSchema, url: { type: 'string' }, method: { type: 'string', enum: ['GET', 'HEAD'] },
        interval_seconds: { type: 'number' }, timeout_ms: { type: 'number' }, expected_status: { type: 'string' },
        keyword: { type: ['string', 'null'] }, failure_threshold: { type: 'number' }, enabled: { type: 'boolean' },
        group_name: { type: 'string' }, notifyEnabled: { type: 'boolean' },
        channelIds: { type: 'array', items: { type: 'string' } },
      },
      additionalProperties: false,
    },
    handler: async (d) => {
      const e = requireRow(await db.prepare('SELECT * FROM monitors WHERE id=?').get(d.id), '监控不存在');
      await db.prepare(`
        UPDATE monitors SET name=?,url=?,method=?,interval_seconds=?,timeout_ms=?,expected_status=?,
          keyword=?,failure_threshold=?,enabled=?,group_name=?,notify_enabled=?,channel_ids_json=?,updated_at=?
        WHERE id=?
      `).run(
        d.name ?? e.name, d.url ?? e.url, d.method ?? e.method, d.interval_seconds ?? e.interval_seconds,
        d.timeout_ms ?? e.timeout_ms, d.expected_status ?? e.expected_status,
        d.keyword === undefined ? e.keyword : d.keyword || null,
        d.failure_threshold ?? e.failure_threshold,
        d.enabled === undefined ? e.enabled : d.enabled ? 1 : 0,
        d.group_name ?? e.group_name,
        d.notifyEnabled === undefined ? e.notify_enabled : d.notifyEnabled ? 1 : 0,
        d.channelIds === undefined ? e.channel_ids_json : JSON.stringify(d.channelIds),
        Date.now(), d.id
      );
      return monitorApi(await db.prepare('SELECT * FROM monitors WHERE id=?').get(d.id));
    },
  },
  {
    name: 'delete_monitor',
    description: '删除 HTTP 监控及其检测记录。',
    scope: 'monitor:write',
    inputSchema: { type: 'object', required: ['id'], properties: { id: idSchema }, additionalProperties: false },
    handler: async ({ id }) => {
      await db.prepare('DELETE FROM monitors WHERE id=?').run(id);
      return { ok: true };
    },
  },
  {
    name: 'trigger_monitor_check',
    description: '立即执行一次 HTTP 拨测并返回检测结果。',
    scope: 'monitor:write',
    inputSchema: { type: 'object', required: ['id'], properties: { id: idSchema }, additionalProperties: false },
    handler: async ({ id }) => {
      const monitor = requireRow(await db.prepare('SELECT * FROM monitors WHERE id=?').get(id), '监控不存在');
      const settings = await getSettings();
      const result = await checkHttpMonitor(monitor, Number(monitor.failure_threshold || settings.httpFailureThreshold || 3));
      return { result, monitor: monitorApi(await db.prepare('SELECT * FROM monitors WHERE id=?').get(id)) };
    },
  },

  {
    name: 'list_notification_channels',
    description: '列出 Webhook/Bark 通知渠道，敏感配置会脱敏。',
    scope: 'channel:read',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async () => (await db.prepare('SELECT * FROM notification_channels ORDER BY created_at DESC').all() as any[]).map(channelToApi),
  },
  {
    name: 'list_notification_deliveries',
    description: '查询通知投递记录，可按渠道或告警过滤。',
    scope: 'channel:read',
    inputSchema: {
      type: 'object',
      properties: { channelId: { type: 'string' }, alertId: { type: 'string' }, limit: { type: 'number' } },
      additionalProperties: false,
    },
    handler: async ({ channelId, alertId, limit = 80 }) => {
      const where: string[] = []; const params: unknown[] = [];
      if (channelId) { where.push('d.channel_id=?'); params.push(channelId); }
      if (alertId) { where.push('d.alert_id=?'); params.push(alertId); }
      return await db.prepare(`
        SELECT d.*, ch.name channel_name, ch.type channel_type
        FROM notification_deliveries d LEFT JOIN notification_channels ch ON ch.id=d.channel_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY d.id DESC LIMIT ?
      `).all(...params, Math.min(limit, 200));
    },
  },
  {
    name: 'create_notification_channel',
    description: '创建通知渠道。type 为 webhook 或 bark；config 示例：webhook {url}，bark {key,serverUrl?}。',
    scope: 'channel:write',
    inputSchema: {
      type: 'object', required: ['type', 'name', 'config'],
      properties: {
        type: { type: 'string', enum: ['webhook', 'bark'] }, name: nameSchema,
        enabled: { type: 'boolean' }, config: { type: 'object' }, events: { type: 'array', items: { type: 'string' } },
        severities: { type: 'array', items: { type: 'string' } }, serverIds: { type: 'array', items: { type: 'string' } },
        monitorIds: { type: 'array', items: { type: 'string' } }, notifyRecovery: { type: 'boolean' },
        timeoutMs: { type: 'number' }, retryCount: { type: 'number' },
      },
      additionalProperties: false,
    },
    handler: async (d) => {
      const id = newId(); const now = Date.now();
      await db.prepare(`
        INSERT INTO notification_channels(id,type,name,config_json,enabled,events_json,severities_json,
          server_ids_json,monitor_ids_json,notify_recovery,timeout_ms,retry_count,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(
        id, d.type, d.name, JSON.stringify(d.config ?? {}), d.enabled === false ? 0 : 1,
        JSON.stringify(d.events ?? []), JSON.stringify(d.severities ?? []),
        JSON.stringify(d.serverIds ?? []), JSON.stringify(d.monitorIds ?? []),
        d.notifyRecovery === false ? 0 : 1, d.timeoutMs ?? 10000, d.retryCount ?? 1, now, now
      );
      return channelToApi(await db.prepare('SELECT * FROM notification_channels WHERE id=?').get(id) as any);
    },
  },
  {
    name: 'update_notification_channel',
    description: '编辑通知渠道；敏感字段传脱敏值或空值时保留原配置。',
    scope: 'channel:write',
    inputSchema: {
      type: 'object', required: ['id'],
      properties: {
        id: idSchema, type: { type: 'string', enum: ['webhook', 'bark'] }, name: nameSchema,
        enabled: { type: 'boolean' }, config: { type: 'object' }, events: { type: 'array', items: { type: 'string' } },
        severities: { type: 'array', items: { type: 'string' } }, serverIds: { type: 'array', items: { type: 'string' } },
        monitorIds: { type: 'array', items: { type: 'string' } }, notifyRecovery: { type: 'boolean' },
        timeoutMs: { type: 'number' }, retryCount: { type: 'number' },
      },
      additionalProperties: false,
    },
    handler: async (d) => {
      const e = requireRow(await db.prepare('SELECT * FROM notification_channels WHERE id=?').get(d.id), '渠道不存在');
      const oldConfig = JSON.parse(e.config_json || '{}');
      const config = d.config ? mergeChannelConfig(oldConfig, d.config) : oldConfig;
      await db.prepare(`
        UPDATE notification_channels SET type=?,name=?,config_json=?,enabled=?,events_json=?,severities_json=?,
          server_ids_json=?,monitor_ids_json=?,notify_recovery=?,timeout_ms=?,retry_count=?,updated_at=? WHERE id=?
      `).run(
        d.type ?? e.type, d.name ?? e.name, JSON.stringify(config),
        d.enabled === undefined ? e.enabled : d.enabled ? 1 : 0,
        JSON.stringify(d.events ?? jsonArray(e.events_json)),
        JSON.stringify(d.severities ?? jsonArray(e.severities_json)),
        JSON.stringify(d.serverIds ?? jsonArray(e.server_ids_json)),
        JSON.stringify(d.monitorIds ?? jsonArray(e.monitor_ids_json)),
        d.notifyRecovery === undefined ? e.notify_recovery : d.notifyRecovery ? 1 : 0,
        d.timeoutMs ?? e.timeout_ms, d.retryCount ?? e.retry_count, Date.now(), d.id
      );
      return channelToApi(await db.prepare('SELECT * FROM notification_channels WHERE id=?').get(d.id) as any);
    },
  },
  {
    name: 'delete_notification_channel',
    description: '删除通知渠道。',
    scope: 'channel:write',
    inputSchema: { type: 'object', required: ['id'], properties: { id: idSchema }, additionalProperties: false },
    handler: async ({ id }) => {
      await db.prepare('DELETE FROM notification_channels WHERE id=?').run(id);
      return { ok: true };
    },
  },
  {
    name: 'test_notification_channel',
    description: '向指定通知渠道发送测试消息。',
    scope: 'channel:write',
    inputSchema: { type: 'object', required: ['id'], properties: { id: idSchema }, additionalProperties: false },
    handler: async ({ id }) => {
      const row = requireRow(await db.prepare('SELECT * FROM notification_channels WHERE id=?').get(id), '渠道不存在');
      const result = await sendChannelTest(row);
      return { ok: true, response: result.response, attempts: result.attempts, durationMs: result.durationMs };
    },
  },

  {
    name: 'list_alerts',
    description: '列出告警事件，可按 firing 或 resolved 状态过滤。',
    scope: 'alert:read',
    inputSchema: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['firing', 'resolved'] }, limit: { type: 'number' } },
      additionalProperties: false,
    },
    handler: async ({ status, limit = 200 }) => {
      const n = Math.min(limit, 1000);
      return status
        ? await db.prepare('SELECT * FROM alert_events WHERE status=? ORDER BY started_at DESC LIMIT ?').all(status, n)
        : await db.prepare('SELECT * FROM alert_events ORDER BY started_at DESC LIMIT ?').all(n);
    },
  },
  {
    name: 'resolve_alert',
    description: '手动恢复/关闭指定告警事件。',
    scope: 'alert:write',
    inputSchema: { type: 'object', required: ['id'], properties: { id: idSchema }, additionalProperties: false },
    handler: async ({ id }) => {
      const alert = requireRow(await db.prepare('SELECT * FROM alert_events WHERE id=?').get(id), '告警不存在');
      await resolveAlert(alert.dedupe_key, '通过 MCP 手动标记恢复');
      return { ok: true };
    },
  },

  {
    name: 'get_settings',
    description: '读取阈值、保留策略和外部访问地址等系统设置。',
    scope: 'settings:read',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: async () => getSettings(),
  },
  {
    name: 'update_settings',
    description: '更新允许通过管理接口修改的系统设置字段。',
    scope: 'settings:write',
    inputSchema: { type: 'object', additionalProperties: true },
    handler: async (patch) => {
      const allowed = new Set(Object.keys(await getSettings()));
      const filtered = Object.fromEntries(Object.entries(patch || {}).filter(([key]) => allowed.has(key)));
      return await updateSettings(filtered);
    },
  },
];

function rpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

export async function handleMcpRequest(c: Context) {
  if (c.req.method !== 'POST') {
    c.header('Allow', 'POST');
    return c.json({ error: 'MCP 端点仅支持 POST JSON-RPC 请求' }, 405);
  }

  const authorization = c.req.header('Authorization') || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!token) return c.json({ error: '缺少 MCP Token' }, 401);

  const tokenRow = await db.prepare(`
    SELECT * FROM mcp_tokens WHERE token_hash=? AND enabled=1 AND revoked_at IS NULL
  `).get(sha256(token)) as any;
  if (!tokenRow) return c.json({ error: 'MCP Token 无效、已停用或已吊销' }, 401);

  await db.prepare('UPDATE mcp_tokens SET last_used_at=? WHERE id=?').run(Date.now(), tokenRow.id);
  const ctx: ToolContext = { tokenId: tokenRow.id, scopes: jsonArray(tokenRow.scopes_json) };

  let payload: unknown;
  try {
    payload = await c.req.json();
  } catch {
    return c.json(rpcError(null, -32700, '请求体不是合法 JSON'), 400);
  }

  const handleOne = async (message: any) => {
    if (!message || message.jsonrpc !== '2.0' || !message.method) {
      return rpcError(message?.id, -32600, '无效的 JSON-RPC 请求');
    }

    if (message.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id: message.id,
        result: {
          protocolVersion: '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'edgeprobe', version: '0.7.0' },
        },
      };
    }

    if (message.method === 'notifications/initialized' || message.method.startsWith('notifications/')) {
      return null;
    }

    if (message.method === 'ping') {
      return { jsonrpc: '2.0', id: message.id, result: {} };
    }

    if (message.method === 'tools/list') {
      const available = tools
        .filter((tool) => ctx.scopes.includes(tool.scope))
        .map(({ name, description, inputSchema, scope }) => ({
          name,
          description,
          inputSchema,
          annotations: { readOnlyHint: scope.endsWith(':read') },
        }));
      return { jsonrpc: '2.0', id: message.id, result: { tools: available } };
    }

    if (message.method === 'tools/call') {
      const name = message.params?.name;
      const args = message.params?.arguments || {};
      const tool = tools.find((item) => item.name === name);
      if (!tool) return rpcError(message.id, -32601, `未知工具: ${name}`);
      if (!ctx.scopes.includes(tool.scope)) {
        return {
          jsonrpc: '2.0',
          id: message.id,
          result: {
            isError: true,
            content: [{ type: 'text', text: `MCP Token 缺少权限: ${tool.scope}` }],
          },
        };
      }
      try {
        const result = await tool.handler(args, ctx);
        return {
          jsonrpc: '2.0',
          id: message.id,
          result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
        };
      } catch (error) {
        return {
          jsonrpc: '2.0',
          id: message.id,
          result: {
            isError: true,
            content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
          },
        };
      }
    }

    return rpcError(message.id, -32601, `不支持的方法: ${message.method}`);
  };

  c.header('MCP-Protocol-Version', '2025-06-18');
  if (Array.isArray(payload)) {
    const responses = (await Promise.all(payload.map(handleOne))).filter(Boolean);
    return c.json(responses);
  }

  const response = await handleOne(payload);
  if (!response) return c.body(null, 202);
  return c.json(response);
}
