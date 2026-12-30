export type Server = {
  id: string;
  name: string;
  group_name: string;
  enabled: number;
  public_visible?: number;
  notifyEnabled?: boolean;
  channelIds?: string[];
  os?: string;
  arch?: string;
  hostname?: string;
  agent_version?: string;
  last_seen_at?: number;
  cpu_percent?: number | null;
  memory_percent?: number | null;
  disk_percent?: number | null;
  memory_used_bytes?: number | null;
  memory_total_bytes?: number | null;
  swap_used_bytes?: number | null;
  disk_used_bytes?: number | null;
  disk_total_bytes?: number | null;
  net_rx_bps?: number | null;
  net_tx_bps?: number | null;
  load_1?: number | null;
  load_5?: number | null;
  uptime_seconds?: number | null;
};

export type DiskDetail = {
  name?: string;
  mount_point?: string;
  file_system?: string;
  total_bytes?: number;
  available_bytes?: number;
};

export type HostInventory = {
  hostname?: string;
  os?: string;
  arch?: string;
  kernel?: string;
  cpu_model?: string;
  cpu_cores?: number;
};

export type ServiceInfo = {
  provider?: string | null;
  billingAmount?: number | null;
  billingCurrency?: string;
  billingCycle?: string;
  dueAt?: number | null;
  reminderDays?: number;
  autoRenew?: boolean;
  billingNote?: string | null;
  trafficQuotaBytes?: number | null;
  trafficUsedBytes?: number | null;
  trafficRxBytes?: number | null;
  trafficTxBytes?: number | null;
  trafficResetDay?: number;
  trafficMode?: 'both' | 'inbound' | 'outbound';
  trafficAlertPercent?: number;
  trafficPeriodStart?: number | null;
  trafficUpdatedAt?: number | null;
};

export type ServiceInfoResponse = {
  service: ServiceInfo | null;
  inventory: HostInventory | null;
  disks: DiskDetail[];
};

export type DomainAsset = {
  id: string;
  domain: string;
  registrar?: string | null;
  registrarExpiresAt?: number | null;
  renewalAmount?: number | null;
  renewalCurrency?: string;
  renewalCycle?: 'monthly' | 'quarterly' | 'yearly' | 'one_time';
  autoRenew?: boolean;
  reminderDays?: number;
  certExpiresAt?: number | null;
  certIssuer?: string | null;
  certSource?: 'manual' | 'auto';
  monitorId?: string | null;
  note?: string | null;
  createdAt?: number;
  updatedAt?: number;
};

export type PublicMonitorStatus = {
  id: string;
  name: string;
  groupName?: string;
  currentUp: boolean;
  checked: boolean;
  lastCheckedAt?: number | null;
  latencyMs?: number | null;
  statusCode?: number | null;
  uptime24h?: number | null;
};

export type PublicServiceStatus = ServiceInfo & {
  serverId: string;
  name: string;
};

export type PublicStatusOverview = {
  generatedAt: number;
  monitors: PublicMonitorStatus[];
  services: PublicServiceStatus[];
};

export type MetricPoint = {
  timestamp: number;
  cpu_percent?: number | null;
  memory_percent?: number | null;
  disk_percent?: number | null;
  net_rx_bps?: number | null;
  net_tx_bps?: number | null;
  load_1?: number | null;
};

export type Monitor = {
  id: string;
  name: string;
  url: string;
  method: 'GET' | 'HEAD';
  interval_seconds: number;
  timeout_ms: number;
  expected_status: string;
  keyword?: string | null;
  failure_threshold: number;
  enabled: number;
  group_name?: string;
  notifyEnabled?: boolean;
  channelIds?: string[];
  last_checked_at?: number | null;
  last_success?: number | null;
  last_latency_ms?: number | null;
  last_status_code?: number | null;
  last_error?: string | null;
  consecutive_failures: number;
};

export type CheckResult = {
  id?: number;
  checked_at: number;
  success: number;
  status_code?: number | null;
  latency_ms?: number | null;
  error?: string | null;
  source?: string;
};

export type MonitorStats = {
  total: number;
  success: number;
  failed: number;
  uptime: number | null;
  avgLatency: number | null;
  minLatency: number | null;
  maxLatency: number | null;
  heartbeats: CheckResult[];
};

export type GlobalStats = {
  serverTotal: number;
  online: number;
  offline: number;
  monitorTotal: number;
  monitorEnabled: number;
  monitorUp: number;
  monitorDown: number;
  activeAlerts: number;
  avgLatency: number | null;
};

export type AlertEvent = {
  id: string;
  dedupe_key: string;
  server_id?: string | null;
  monitor_id?: string | null;
  title: string;
  message: string;
  status: 'firing' | 'resolved';
  severity: string;
  type: string;
  context_json?: string | null;
  started_at: number;
  resolved_at?: number | null;
};

export type Channel = {
  id: string;
  type: 'webhook' | 'bark';
  name: string;
  enabled: boolean;
  config: Record<string, unknown>;
  events: string[];
  severities: string[];
  serverIds: string[];
  monitorIds: string[];
  notifyRecovery: boolean;
  timeoutMs: number;
  retryCount: number;
};

export type Delivery = {
  id: number;
  alert_id: string | null;
  channel_id: string | null;
  channel_name?: string | null;
  channel_type?: string | null;
  event: string;
  success: number;
  attempts: number;
  duration_ms?: number | null;
  response?: string | null;
  created_at: number;
};

export type DeliveryStats = {
  hours: number;
  attempts: number;
  success: number;
  failed: number;
  successRate: number | null;
  avgDurationMs: number | null;
  channels: Record<string, {
    attempts: number;
    success: number;
    successRate: number | null;
    avgDurationMs: number | null;
  }>;
};

export type TotpStatus = {
  enabled: boolean;
  enabledAt: number | null;
  recoveryCodesRemaining: number;
};

export type McpScope = {
  group: string;
  scope: string;
  label: string;
};

export type McpToken = {
  id: string;
  name: string;
  token_prefix: string;
  scopes: string[];
  enabled: number;
  last_used_at?: number | null;
  created_at: number;
  updated_at: number;
  revoked_at?: number | null;
};

export type CreatedMcpToken = McpToken & { token: string };

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });

  if (response.status === 204) return undefined as T;
  const text = await response.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!response.ok) {
    throw new Error(data?.error || `请求失败 (${response.status})`);
  }
  return data as T;
}

export const api = {
  login: (username: string, password: string, extra: { totpCode?: string; recoveryCode?: string } = {}) =>
    request<{ username: string }>('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ username, password, ...extra }),
    }),
  logout: () => request('/api/admin/logout', { method: 'POST' }),
  me: () => request<{ username: string }>('/api/admin/me'),
  stats: () => request<GlobalStats>('/api/admin/stats'),

  servers: () => request<Server[]>('/api/admin/servers'),
  createServer: (body: { name: string; group_name?: string; notifyEnabled?: boolean; channelIds?: string[] }) =>
    request<Server & { token: string }>('/api/admin/servers', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateServer: (
    id: string,
    body: Partial<Pick<Server, 'name' | 'group_name' | 'enabled' | 'notifyEnabled' | 'channelIds'>>
  ) =>
    request<Server>(`/api/admin/servers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteServer: (id: string) =>
    request(`/api/admin/servers/${id}`, { method: 'DELETE' }),
  resetToken: (id: string) =>
    request<{ token: string }>(`/api/admin/servers/${id}/reset-token`, { method: 'POST' }),
  metrics: (id: string, range = '24h') =>
    request<MetricPoint[]>(`/api/admin/servers/${id}/metrics?range=${range}`),
  serviceInfo: (id: string) =>
    request<ServiceInfoResponse>(`/api/admin/servers/${id}/service-info`),
  saveServiceInfo: (id: string, body: ServiceInfo) =>
    request<{ service: ServiceInfo }>(`/api/admin/servers/${id}/service-info`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  domains: (monitorId?: string) =>
    request<DomainAsset[]>(`/api/admin/domains${monitorId ? `?monitorId=${encodeURIComponent(monitorId)}` : ''}`),
  createDomain: (body: Partial<DomainAsset>) =>
    request<DomainAsset>('/api/admin/domains', { method: 'POST', body: JSON.stringify(body) }),
  updateDomain: (id: string, body: Partial<DomainAsset>) =>
    request<DomainAsset>(`/api/admin/domains/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteDomain: (id: string) =>
    request(`/api/admin/domains/${id}`, { method: 'DELETE' }),

  statusUnlock: (password: string) =>
    request<{ ok: boolean }>('/api/status/unlock', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  statusOverview: () => request<PublicStatusOverview>('/api/status/overview'),

  monitors: () => request<Monitor[]>('/api/admin/monitors'),
  createMonitor: (body: Record<string, unknown>) =>
    request<Monitor>('/api/admin/monitors', { method: 'POST', body: JSON.stringify(body) }),
  updateMonitor: (id: string, body: Record<string, unknown>) =>
    request<Monitor>(`/api/admin/monitors/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteMonitor: (id: string) =>
    request(`/api/admin/monitors/${id}`, { method: 'DELETE' }),
  results: (id: string, limit = 200) =>
    request<CheckResult[]>(`/api/admin/monitors/${id}/results?limit=${limit}`),
  monitorStats: (id: string, range = '24h') =>
    request<MonitorStats>(`/api/admin/monitors/${id}/stats?range=${range}`),
  monitorStatsMap: (range = '24h') =>
    request<Record<string, MonitorStats>>(`/api/admin/monitors/stats?range=${range}`),
  checkMonitor: (id: string) =>
    request<{ ok?: boolean; monitor: Monitor; result: unknown }>(
      `/api/admin/monitors/${id}/check`,
      { method: 'POST' }
    ),

  alerts: (status?: 'firing' | 'resolved') =>
    request<AlertEvent[]>(
      `/api/admin/alerts?limit=200${status ? `&status=${status}` : ''}`
    ),
  resolveAlert: (id: string) =>
    request(`/api/admin/alerts/${id}/resolve`, { method: 'POST' }),

  channels: () => request<Channel[]>('/api/admin/channels'),
  createChannel: (body: Record<string, unknown>) =>
    request<Channel>('/api/admin/channels', { method: 'POST', body: JSON.stringify(body) }),
  updateChannel: (id: string, body: Record<string, unknown>) =>
    request<Channel>(`/api/admin/channels/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteChannel: (id: string) =>
    request(`/api/admin/channels/${id}`, { method: 'DELETE' }),
  testChannel: (id: string) =>
    request<{ ok: boolean; result?: string; attempts?: number; durationMs?: number; error?: string }>(
      `/api/admin/channels/${id}/test`,
      { method: 'POST' }
    ),
  deliveries: (params: { channelId?: string; alertId?: string; limit?: number } = {}) => {
    const query = new URLSearchParams();
    if (params.channelId) query.set('channelId', params.channelId);
    if (params.alertId) query.set('alertId', params.alertId);
    query.set('limit', String(params.limit || 80));
    return request<Delivery[]>(`/api/admin/deliveries?${query.toString()}`);
  },
  deliveryStats: (hours = 24) =>
    request<DeliveryStats>(`/api/admin/deliveries/stats?hours=${hours}`),

  totpStatus: () => request<TotpStatus>('/api/admin/totp/status'),
  totpSetup: () =>
    request<{ secret: string; otpauthUrl: string }>('/api/admin/totp/setup', { method: 'POST' }),
  totpEnable: (secret: string, code: string) =>
    request<{ enabled: boolean; recoveryCodes: string[] }>('/api/admin/totp/enable', {
      method: 'POST',
      body: JSON.stringify({ secret, code }),
    }),
  totpDisable: (body: { password: string; totpCode?: string; recoveryCode?: string }) =>
    request<{ enabled: boolean }>('/api/admin/totp/disable', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  totpRegenerate: (password: string, code: string) =>
    request<{ recoveryCodes: string[] }>('/api/admin/totp/recovery/regenerate', {
      method: 'POST',
      body: JSON.stringify({ password, code }),
    }),

  mcpScopes: () => request<{ scopes: McpScope[] }>('/api/admin/mcp/scopes'),
  mcpTokens: () => request<McpToken[]>('/api/admin/mcp/tokens'),
  createMcpToken: (body: { name: string; scopes: string[] }) =>
    request<CreatedMcpToken>('/api/admin/mcp/tokens', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateMcpToken: (id: string, body: { name?: string; enabled?: boolean; scopes?: string[] }) =>
    request(`/api/admin/mcp/tokens/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteMcpToken: (id: string) =>
    request(`/api/admin/mcp/tokens/${id}`, { method: 'DELETE' }),

  settings: () => request<Record<string, number | string>>('/api/admin/settings'),
  saveSettings: (body: Record<string, unknown>) =>
    request('/api/admin/settings', { method: 'PUT', body: JSON.stringify(body) }),
};
