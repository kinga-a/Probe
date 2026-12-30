import { db, getSettings } from './db.js';

export type AlertRow = {
  id: string;
  dedupe_key?: string;
  server_id?: string | null;
  monitor_id?: string | null;
  title: string;
  message: string;
  status: string;
  type: string;
  severity: string;
  context_json?: string | null;
  started_at: number;
  resolved_at: number | null;
};

export type ChannelRow = {
  id: string;
  type: 'webhook' | 'bark' | string;
  name: string;
  config_json: string;
  enabled: number;
  events_json?: string;
  severities_json?: string;
  server_ids_json?: string;
  monitor_ids_json?: string;
  notify_recovery?: number;
  timeout_ms?: number;
  retry_count?: number;
};

type DispatchEvent = 'firing' | 'resolved' | 'test';

const SENSITIVE_PATTERN = /(key|token|secret|password|authorization|signature|sign)/i;

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function maskSecret(value: unknown): string {
  const text = String(value || '');
  if (!text) return '';
  if (text.length <= 8) return '****';
  return `${text.slice(0, 4)}****${text.slice(-4)}`;
}

function maskUrl(value: string): string {
  try {
    const url = new URL(value);
    for (const key of ['token', 'key', 'secret', 'signature', 'sign', 'password']) {
      if (url.searchParams.has(key)) url.searchParams.set(key, '****');
    }
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length) {
      const last = parts[parts.length - 1];
      if (last.length >= 12 && /^[A-Za-z0-9_\-.:=]+$/.test(last)) {
        parts[parts.length - 1] = maskSecret(last);
        url.pathname = `/${parts.join('/')}`;
      }
    }
    return url.toString();
  } catch {
    return value.length > 12 ? maskSecret(value) : value;
  }
}

function maskConfig(config: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = { ...config };
  for (const [key, value] of Object.entries(result)) {
    if (key === 'url' && typeof value === 'string') {
      result[key] = maskUrl(value);
    } else if (SENSITIVE_PATTERN.test(key) && typeof value === 'string' && value) {
      result[key] = maskSecret(value);
    } else if (key === 'headers' && value && typeof value === 'object') {
      const headers: Record<string, unknown> = { ...value };
      for (const [headerName, headerValue] of Object.entries(headers)) {
        if (SENSITIVE_PATTERN.test(headerName) && typeof headerValue === 'string') {
          headers[headerName] = maskSecret(headerValue);
        }
      }
      result[key] = headers;
    }
  }
  return result;
}

export function mergeChannelConfig(
  oldConfig: Record<string, any>,
  nextConfig: Record<string, any>
): Record<string, any> {
  const merged: Record<string, any> = { ...oldConfig };
  for (const [key, value] of Object.entries(nextConfig)) {
    const isMaskedOrEmpty =
      typeof value === 'string' && (value.includes('****') || value.trim() === '');
    const sensitiveKey = key === 'url' || SENSITIVE_PATTERN.test(key);

    if (sensitiveKey && isMaskedOrEmpty && oldConfig[key]) {
      merged[key] = oldConfig[key];
      continue;
    }

    if (
      key === 'headers' &&
      value &&
      typeof value === 'object' &&
      oldConfig.headers &&
      typeof oldConfig.headers === 'object'
    ) {
      const oldHeaders = oldConfig.headers as Record<string, unknown>;
      const nextHeaders = { ...(value as Record<string, unknown>) };
      for (const [headerName, headerValue] of Object.entries(nextHeaders)) {
        if (
          SENSITIVE_PATTERN.test(headerName) &&
          typeof headerValue === 'string' &&
          (headerValue.includes('****') || headerValue.trim() === '') &&
          oldHeaders[headerName]
        ) {
          nextHeaders[headerName] = oldHeaders[headerName];
        }
      }
      merged.headers = nextHeaders;
      continue;
    }

    merged[key] = value;
  }
  return merged;
}

export function channelToApi(row: ChannelRow) {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    enabled: !!row.enabled,
    config: maskConfig(parseJson<Record<string, any>>(row.config_json, {})),
    events: parseJson<string[]>(row.events_json, []),
    severities: parseJson<string[]>(row.severities_json, []),
    serverIds: parseJson<string[]>(row.server_ids_json, []),
    monitorIds: parseJson<string[]>(row.monitor_ids_json, []),
    notifyRecovery: row.notify_recovery == null ? true : !!row.notify_recovery,
    timeoutMs: Number(row.timeout_ms || 10000),
    retryCount: Number(row.retry_count ?? 1),
  };
}

export function alertCategory(type: string): string {
  if (type === 'server_offline') return 'offline';
  if (type === 'http_down' || type.startsWith('http_') || type.includes('monitor')) return 'http';
  if (
    type.startsWith('cpu_') ||
    type.startsWith('memory_') ||
    type.startsWith('disk_') ||
    type.includes('resource')
  ) {
    return 'resource';
  }
  if (
    type.startsWith('domain_') ||
    type.startsWith('cert_') ||
    type.startsWith('billing_') ||
    type.startsWith('traffic_')
  ) {
    return 'asset';
  }
  if (type === 'test') return 'test';
  return 'system';
}

async function getResource(alert: AlertRow) {
  if (alert.server_id) {
    const row = await db
      .prepare('SELECT id, name, hostname, notify_enabled, channel_ids_json FROM servers WHERE id = ?')
      .get(alert.server_id) as
      | { id: string; name: string; hostname?: string; notify_enabled?: number; channel_ids_json?: string }
      | undefined;
    if (row) {
      return {
        kind: 'server' as const,
        id: row.id,
        name: row.name,
        target: row.hostname || null,
        notifyEnabled: row.notify_enabled == null ? true : row.notify_enabled === 1,
        channelIds: parseJson<string[]>(row.channel_ids_json, []),
      };
    }
  }
  if (alert.monitor_id) {
    const row = await db
      .prepare('SELECT id, name, url, method, notify_enabled, channel_ids_json FROM monitors WHERE id = ?')
      .get(alert.monitor_id) as
      | {
          id: string;
          name: string;
          url: string;
          method?: string;
          notify_enabled?: number;
          channel_ids_json?: string;
        }
      | undefined;
    if (row) {
      return {
        kind: 'monitor' as const,
        id: row.id,
        name: row.name,
        target: row.url,
        method: row.method,
        notifyEnabled: row.notify_enabled == null ? true : row.notify_enabled === 1,
        channelIds: parseJson<string[]>(row.channel_ids_json, []),
      };
    }
  }
  return null;
}

async function buildLinks(alert: AlertRow): Promise<Record<string, string>> {
  const settings = await getSettings();
  const base = String(settings.publicBaseUrl || '').replace(/\/$/, '');
  if (!base) return {};
  if (alert.server_id) return { detail: `${base}/#/servers/${alert.server_id}` };
  if (alert.monitor_id) return { monitors: `${base}/#/monitors` };
  return { alerts: `${base}/#/alerts` };
}

export async function buildPayload(alert: AlertRow, event: DispatchEvent) {
  const context = parseJson<Record<string, unknown>>(alert.context_json, {});
  const resource = await getResource(alert);
  const durationMs =
    event === 'resolved' && alert.resolved_at
      ? Math.max(0, alert.resolved_at - alert.started_at)
      : null;

  return {
    event,
    category: alertCategory(alert.type),
    alert_id: alert.id,
    dedupe_key: alert.dedupe_key,
    type: alert.type,
    severity: alert.severity,
    title: alert.title,
    message: alert.message,
    status: alert.status,
    context,
    resource,
    links: await buildLinks(alert),
    started_at: alert.started_at,
    resolved_at: alert.resolved_at,
    duration_ms: durationMs,
    timestamp: Date.now(),
  };
}

function channelMatches(channel: ChannelRow, payload: Awaited<ReturnType<typeof buildPayload>>): boolean {
  if (payload.event === 'test') return true;
  if (payload.event === 'resolved' && channel.notify_recovery === 0) return false;

  if (payload.resource && payload.resource.notifyEnabled === false) return false;
  const resourceChannelIds = payload.resource?.channelIds || [];
  if (resourceChannelIds.length && !resourceChannelIds.includes(channel.id)) return false;

  const events = parseJson<string[]>(channel.events_json, []);
  if (events.length && !events.includes(payload.category)) return false;

  const severities = parseJson<string[]>(channel.severities_json, []);
  if (severities.length && !severities.includes(payload.severity)) return false;

  const serverIds = parseJson<string[]>(channel.server_ids_json, []);
  const monitorIds = parseJson<string[]>(channel.monitor_ids_json, []);
  if (serverIds.length || monitorIds.length) {
    const serverMatch = !!payload.resource?.id &&
      payload.resource.kind === 'server' &&
      serverIds.includes(payload.resource.id);
    const monitorMatch = !!payload.resource?.id &&
      payload.resource.kind === 'monitor' &&
      monitorIds.includes(payload.resource.id);
    if (!serverMatch && !monitorMatch) return false;
  }

  return true;
}

function isRetryableStatus(status: number) {
  return status === 408 || status === 429 || status >= 500;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function sendWebhook(
  config: Record<string, any>,
  payload: unknown,
  timeoutMs: number
): Promise<string> {
  if (!config.url) throw new Error('Webhook URL 未配置');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(config.headers && typeof config.headers === 'object' ? config.headers : {}),
  };
  const response = await fetchWithTimeout(
    config.url,
    { method: config.method || 'POST', headers, body: JSON.stringify(payload) },
    timeoutMs
  );
  const text = await response.text();
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`) as Error & {
      retryable?: boolean;
    };
    error.retryable = isRetryableStatus(response.status);
    throw error;
  }
  return text.slice(0, 500) || `HTTP ${response.status}`;
}

async function sendBark(
  config: Record<string, any>,
  alert: AlertRow,
  event: DispatchEvent,
  payload: Awaited<ReturnType<typeof buildPayload>>,
  timeoutMs: number
): Promise<string> {
  if (!config.key) throw new Error('Bark Key 未配置');
  const server = String(config.server || 'https://api.day.app').replace(/\/$/, '');
  const title = `${event === 'resolved' ? '✅ 恢复' : event === 'test' ? '🔔 测试' : '⚠️ 告警'} · ${alert.title}`;
  const body = alert.message;
  const barkPayload: Record<string, unknown> = {
    device_key: config.key,
    title,
    body,
    group: config.group || 'EdgeProbe',
    level: config.level || (alert.severity === 'critical' ? 'timeSensitive' : 'active'),
  };
  const link = payload.links?.detail || payload.links?.monitors || payload.links?.alerts;
  if (link) barkPayload.url = link;

  const response = await fetchWithTimeout(
    `${server}/push`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(barkPayload),
    },
    timeoutMs
  );
  const text = await response.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    // Bark 兼容服务可能返回纯文本。
  }
  if (!response.ok || (data && data.code && data.code !== 200)) {
    const message = data?.message || text.slice(0, 300) || `HTTP ${response.status}`;
    const error = new Error(`Bark 发送失败: ${message}`) as Error & { retryable?: boolean };
    error.retryable = response.status >= 500 || response.status === 429;
    throw error;
  }
  return text.slice(0, 500) || 'ok';
}

async function withRetry<T>(
  operation: (attempt: number) => Promise<T>,
  retryCount: number
): Promise<{ result: T; attempts: number }> {
  const maxAttempts = Math.max(1, Math.min(4, Number(retryCount || 0) + 1));
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return { result: await operation(attempt), attempts: attempt };
    } catch (error) {
      lastError = error;
      const retryable = (error as { retryable?: boolean })?.retryable !== false;
      if (attempt >= maxAttempts || !retryable) break;
      await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function recordDelivery(input: {
  alertId: string | null;
  channelId: string;
  event: DispatchEvent;
  success: boolean;
  attempts: number;
  durationMs: number;
  response: string;
}) {
  await db.prepare(`
    INSERT INTO notification_deliveries(
      alert_id, channel_id, event, success, attempts, duration_ms, response, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.alertId,
    input.channelId,
    input.event,
    input.success ? 1 : 0,
    input.attempts,
    input.durationMs,
    input.response.slice(0, 800),
    Date.now()
  );
}

async function sendToChannel(
  channel: ChannelRow,
  alert: AlertRow,
  event: DispatchEvent
): Promise<{ response: string; attempts: number; durationMs: number }> {
  const config = parseJson<Record<string, any>>(channel.config_json, {});
  const timeoutMs = Number(channel.timeout_ms || config.timeoutMs || 10000);
  const retryCount = Number(channel.retry_count ?? config.retryCount ?? 1);
  const payload = await buildPayload(alert, event);
  const started = Date.now();

  const { result, attempts } = await withRetry(async () => {
    if (channel.type === 'webhook') {
      return sendWebhook(config, payload, timeoutMs);
    }
    if (channel.type === 'bark') {
      return sendBark(config, alert, event, payload, timeoutMs);
    }
    throw new Error(`暂不支持的通知类型: ${channel.type}`);
  }, retryCount);

  return { response: result, attempts, durationMs: Date.now() - started };
}

export async function dispatchAlert(alert: AlertRow, event: 'firing' | 'resolved' = 'firing') {
  const channels = await db.prepare(`
    SELECT * FROM notification_channels WHERE enabled = 1
  `).all() as ChannelRow[];
  const payload = await buildPayload(alert, event);
  let attempted = 0;

  await Promise.all(channels.map(async (channel) => {
    if (!channelMatches(channel, payload)) return;
    attempted += 1;
    const started = Date.now();
    try {
      const result = await sendToChannel(channel, alert, event);
      await recordDelivery({
        alertId: alert.id,
        channelId: channel.id,
        event,
        success: true,
        attempts: result.attempts,
        durationMs: result.durationMs,
        response: result.response,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await recordDelivery({
        alertId: alert.id,
        channelId: channel.id,
        event,
        success: false,
        attempts: Math.max(1, Number(channel.retry_count || 0) + 1),
        durationMs: Date.now() - started,
        response: message,
      });
      console.error(`[notify] ${channel.name} 发送失败:`, message);
    }
  }));

  if (attempted > 0) {
    await db.prepare(`
      UPDATE alert_events
      SET last_sent_at = ?, send_count = send_count + 1
      WHERE id = ?
    `).run(Date.now(), alert.id);
  }
}

export async function sendChannelTest(channel: ChannelRow) {
  const testAlert: AlertRow = {
    id: 'test',
    title: 'EdgeProbe 测试通知',
    message: '如果你收到这条消息，说明通知渠道配置成功。',
    status: 'firing',
    type: 'test',
    severity: 'info',
    context_json: '{}',
    started_at: Date.now(),
    resolved_at: null,
  };

  try {
    const result = await sendToChannel(channel, testAlert, 'test');
    recordDelivery({
      alertId: null,
      channelId: channel.id,
      event: 'test',
      success: true,
      attempts: result.attempts,
      durationMs: result.durationMs,
      response: result.response,
    });
    return { ok: true, ...result };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    recordDelivery({
      alertId: null,
      channelId: channel.id,
      event: 'test',
      success: false,
      attempts: Math.max(1, Number(channel.retry_count || 0) + 1),
      durationMs: 0,
      response: message,
    });
    throw error;
  }
}
