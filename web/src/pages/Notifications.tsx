import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  api,
  type Channel,
  type Delivery,
  type DeliveryStats,
  type Monitor,
  type Server,
} from '../api';
import { formatTime } from '../format';
import { Empty, Icon, Kpi, Modal, StatusPill } from '../ui';

const eventOptions: [string, string][] = [
  ['offline', '服务器离线'],
  ['resource', '资源阈值'],
  ['http', 'HTTP 拨测'],
  ['asset', '账单/域名/证书'],
];

const severityOptions: [string, string][] = [
  ['critical', '严重'],
  ['warning', '警告'],
  ['info', '提示'],
];

type ChannelFormState = {
  id?: string;
  type: 'webhook' | 'bark';
  name: string;
  url: string;
  key: string;
  server: string;
  events: string[];
  severities: string[];
  serverIds: string[];
  monitorIds: string[];
  notifyRecovery: boolean;
  enabled: boolean;
  timeoutMs: number;
  retryCount: number;
};

const emptyChannel: ChannelFormState = {
  type: 'webhook',
  name: '',
  url: '',
  key: '',
  server: 'https://api.day.app',
  events: [],
  severities: [],
  serverIds: [],
  monitorIds: [],
  notifyRecovery: true,
  enabled: true,
  timeoutMs: 10000,
  retryCount: 1,
};

function toggleValue(list: string[], value: string) {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

function CheckPills({
  options,
  values,
  onChange,
}: {
  options: [string, string][];
  values: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <div className="check-pills">
      {options.map(([value, label]) => {
        const active = values.includes(value);
        return (
          <button
            type="button"
            key={value}
            className={`check-pill ${active ? 'active' : ''}`}
            onClick={() => onChange(toggleValue(values, value))}
          >
            {active ? '✓ ' : ''}{label}
          </button>
        );
      })}
    </div>
  );
}

export function NotificationsPage() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [servers, setServers] = useState<Server[]>([]);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [stats, setStats] = useState<DeliveryStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState<ChannelFormState>(emptyChannel);
  const [saving, setSaving] = useState(false);
  const [pageError, setPageError] = useState('');
  const [testingId, setTestingId] = useState('');
  const [testMessage, setTestMessage] = useState<Record<string, string>>({});
  const [logChannel, setLogChannel] = useState<Channel | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const load = useCallback(async () => {
    const [channelList, serverList, monitorList, deliveryStats] = await Promise.all([
      api.channels(),
      api.servers(),
      api.monitors(),
      api.deliveryStats(24),
    ]);
    setChannels(channelList);
    setServers(serverList);
    setMonitors(monitorList);
    setStats(deliveryStats);
    setLoading(false);
  }, []);

  useEffect(() => {
    load().catch((err) => {
      setPageError(err instanceof Error ? err.message : '加载通知数据失败');
      setLoading(false);
    });
  }, [load]);

  const eventLabel = useMemo(() => Object.fromEntries(eventOptions), []);
  const severityLabel = useMemo(() => Object.fromEntries(severityOptions), []);
  const enabledCount = channels.filter((c) => c.enabled).length;

  function openCreate() {
    setForm(emptyChannel);
    setPageError('');
    setEditorOpen(true);
  }

  function openEdit(channel: Channel) {
    const config = channel.config as { url?: string; key?: string; server?: string };
    setForm({
      id: channel.id,
      type: channel.type,
      name: channel.name,
      url: '',
      key: '',
      server: config.server || 'https://api.day.app',
      events: channel.events || [],
      severities: channel.severities || [],
      serverIds: channel.serverIds || [],
      monitorIds: channel.monitorIds || [],
      notifyRecovery: channel.notifyRecovery,
      enabled: channel.enabled,
      timeoutMs: channel.timeoutMs || 10000,
      retryCount: channel.retryCount ?? 1,
    });
    setPageError('');
    setEditorOpen(true);
  }

  async function submitChannel(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setPageError('');
    try {
      const config = form.type === 'webhook'
        ? { url: form.url, method: 'POST' }
        : { key: form.key, server: form.server };
      const body = {
        type: form.type,
        name: form.name,
        enabled: form.enabled,
        config,
        events: form.events,
        severities: form.severities,
        serverIds: form.serverIds,
        monitorIds: form.monitorIds,
        notifyRecovery: form.notifyRecovery,
        timeoutMs: Number(form.timeoutMs),
        retryCount: Number(form.retryCount),
      };
      if (form.id) await api.updateChannel(form.id, body);
      else await api.createChannel(body);
      setEditorOpen(false);
      await load();
    } catch (err) {
      setPageError(err instanceof Error ? err.message : '渠道保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function toggleChannel(channel: Channel) {
    await api.updateChannel(channel.id, { enabled: !channel.enabled });
    await load();
  }

  async function testChannel(id: string) {
    setTestingId(id);
    setTestMessage((m) => ({ ...m, [id]: '发送中...' }));
    try {
      const result = await api.testChannel(id);
      setTestMessage((m) => ({
        ...m,
        [id]: `测试成功${result.durationMs != null ? ` · ${result.durationMs}ms` : ''}${result.attempts && result.attempts > 1 ? ` · ${result.attempts} 次尝试` : ''}`,
      }));
      await load();
    } catch (err) {
      setTestMessage((m) => ({ ...m, [id]: err instanceof Error ? err.message : '测试失败' }));
    } finally {
      setTestingId('');
    }
  }

  async function openLogs(channel: Channel) {
    setLogChannel(channel);
    setLoadingLogs(true);
    setDeliveries([]);
    try {
      setDeliveries(await api.deliveries({ channelId: channel.id, limit: 80 }));
    } finally {
      setLoadingLogs(false);
    }
  }

  return (
    <>
      <div className="notify-toolbar">
        <div>
          <h2 className="notify-page-title">通知渠道</h2>
          <p className="tiny muted">状态变化时推送到 Webhook 或 Bark；可按事件、级别、资源和恢复状态过滤。</p>
        </div>
        <button onClick={openCreate}><Icon name="plus" size={15} /> 添加通知</button>
      </div>

      {pageError && <div className="error-banner">{pageError}</div>}

      <div className="kpi-grid">
        <Kpi label="通知渠道" value={channels.length} hint={`${enabledCount} 个启用中`} icon="bell" tone="blue" />
        <Kpi label="近 24 小时尝试" value={stats?.attempts ?? 0} hint={`成功 ${stats?.success ?? 0} · 失败 ${stats?.failed ?? 0}`} icon="refresh" tone="violet" />
        <Kpi label="送达率" value={stats?.successRate == null ? '—' : `${stats.successRate}%`} hint="按投递记录统计" icon="check" tone="green" />
        <Kpi label="平均送达耗时" value={stats?.avgDurationMs == null ? '—' : `${stats.avgDurationMs}ms`} hint="包含重试与等待时间" icon="monitor" tone="amber" />
      </div>

      {loading ? (
        <div className="notify-grid">
          {Array.from({ length: 2 }).map((_, i) => <div key={i} className="skeleton" style={{ height: 230 }} />)}
        </div>
      ) : channels.length === 0 ? (
        <section className="panel">
          <Empty
            icon="bell"
            title="尚未配置通知渠道"
            description="添加 Webhook 或 Bark，在离线、资源异常和拨测失败时接收提醒。"
            action={<button onClick={openCreate}><Icon name="plus" size={15} /> 添加通知</button>}
          />
        </section>
      ) : (
        <div className="notify-grid">
          {channels.map((channel) => {
            const config = channel.config as { url?: string; server?: string };
            const desc = channel.type === 'webhook'
              ? config.url
              : `${config.server || 'Bark'} · Key 已安全保存`;
            const channelStats = stats?.channels[channel.id];
            const test = testMessage[channel.id];
            return (
              <section className={`notify-card panel ${channel.enabled ? '' : 'disabled'}`} key={channel.id}>
                <div className="notify-card-head">
                  <div className="notify-identity">
                    <span className={`channel-logo ${channel.type}`}>{channel.type === 'webhook' ? 'W' : 'B'}</span>
                    <div style={{ minWidth: 0 }}>
                      <div className="notify-name-row">
                        <strong>{channel.name}</strong>
                        <span className="notify-type">{channel.type === 'webhook' ? 'Webhook' : 'Bark'}</span>
                      </div>
                      <div className="notify-desc mono">{desc}</div>
                    </div>
                  </div>
                  <label className="switch" title={channel.enabled ? '点击停用' : '点击启用'}>
                    <input type="checkbox" checked={channel.enabled} onChange={() => toggleChannel(channel)} />
                    <span />
                  </label>
                </div>

                <div className="notify-tags">
                  <span>{channel.events.length ? channel.events.map((e) => eventLabel[e] || e).join('、') : '全部事件'}</span>
                  <span>{channel.severities.length ? channel.severities.map((s) => severityLabel[s] || s).join('、') : '全部级别'}</span>
                  <span>{channel.notifyRecovery ? '发送恢复' : '不发送恢复'}</span>
                  {(channel.serverIds.length + channel.monitorIds.length) > 0 && (
                    <span>指定渠道资源 {channel.serverIds.length + channel.monitorIds.length}</span>
                  )}
                </div>

                <div className="notify-mini-stats">
                  <div>
                    <span>近 24 小时尝试</span>
                    <strong>{channelStats?.attempts ?? 0}</strong>
                  </div>
                  <div>
                    <span>送达率</span>
                    <strong>{channelStats?.successRate == null ? '—' : `${channelStats.successRate}%`}</strong>
                  </div>
                  <div>
                    <span>平均耗时</span>
                    <strong>{channelStats?.avgDurationMs == null ? '—' : `${channelStats.avgDurationMs}ms`}</strong>
                  </div>
                </div>
                <div className="notify-progress">
                  <span style={{ width: `${channelStats?.successRate ?? 0}%` }} />
                </div>

                {test && (
                  <div className={`tiny notify-test ${test.includes('失败') || test.includes('错误') ? 'error' : 'success'}`}>
                    {test}
                  </div>
                )}

                <div className="notify-card-actions">
                  <button className="text-action" onClick={() => testChannel(channel.id)} disabled={testingId === channel.id}>
                    <Icon name="refresh" size={15} /> {testingId === channel.id ? '发送中' : '发送测试'}
                  </button>
                  <button className="text-action" onClick={() => openLogs(channel)}>
                    <Icon name="monitor" size={15} /> 投递记录
                  </button>
                  <button className="text-action" onClick={() => openEdit(channel)}>
                    <Icon name="edit" size={15} /> 编辑
                  </button>
                  <button
                    className="text-action danger"
                    onClick={async () => {
                      if (confirm('删除该通知渠道？')) {
                        await api.deleteChannel(channel.id);
                        await load();
                      }
                    }}
                  >
                    <Icon name="trash" size={15} /> 删除
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      )}

      <Modal open={editorOpen} title={form.id ? '编辑通知渠道' : '添加通知渠道'} onClose={() => setEditorOpen(false)}>
        <form className="form-grid" onSubmit={submitChannel}>
          <div className="field">
            <label>类型</label>
            <select value={form.type} disabled={!!form.id} onChange={(e) => setForm({ ...form, type: e.target.value as ChannelFormState['type'] })}>
              <option value="webhook">通用 Webhook</option>
              <option value="bark">Bark</option>
            </select>
          </div>
          <div className="field">
            <label>名称</label>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例如：运维群 / iPhone" required />
          </div>

          {form.type === 'webhook' ? (
            <div className="field" style={{ gridColumn: '1/-1' }}>
              <label>Webhook URL</label>
              <input
                type="url"
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
                placeholder={form.id ? '已保存，留空表示不修改' : 'https://example.com/hook'}
                required={!form.id}
              />
              <span className="help">统一 JSON 包含 event、category、alert、resource、context 和 links。</span>
            </div>
          ) : (
            <>
              <div className="field" style={{ gridColumn: '1/-1' }}>
                <label>Bark Key</label>
                <input
                  value={form.key}
                  onChange={(e) => setForm({ ...form, key: e.target.value })}
                  placeholder={form.id ? '已保存，留空表示不修改' : 'Bark device key'}
                  required={!form.id}
                />
              </div>
              <div className="field" style={{ gridColumn: '1/-1' }}>
                <label>Bark 服务地址</label>
                <input type="url" value={form.server} onChange={(e) => setForm({ ...form, server: e.target.value })} />
              </div>
            </>
          )}

          <div className="field" style={{ gridColumn: '1/-1' }}>
            <label>订阅事件（不选表示全部）</label>
            <CheckPills options={eventOptions} values={form.events} onChange={(events) => setForm({ ...form, events })} />
          </div>
          <div className="field" style={{ gridColumn: '1/-1' }}>
            <label>告警级别（不选表示全部）</label>
            <CheckPills options={severityOptions} values={form.severities} onChange={(severities) => setForm({ ...form, severities })} />
          </div>

          <div className="field" style={{ gridColumn: '1/-1' }}>
            <label>指定服务器（不选表示全部服务器）</label>
            <div className="scope-list">
              {servers.length === 0 && <span className="tiny muted">暂无服务器</span>}
              {servers.map((server) => (
                <label key={server.id} className="scope-item">
                  <input
                    type="checkbox"
                    checked={form.serverIds.includes(server.id)}
                    onChange={() => setForm({ ...form, serverIds: toggleValue(form.serverIds, server.id) })}
                  />
                  {server.name}
                </label>
              ))}
            </div>
          </div>

          <div className="field" style={{ gridColumn: '1/-1' }}>
            <label>指定 HTTP 监控（不选表示全部监控）</label>
            <div className="scope-list">
              {monitors.length === 0 && <span className="tiny muted">暂无 HTTP 监控</span>}
              {monitors.map((monitor) => (
                <label key={monitor.id} className="scope-item">
                  <input
                    type="checkbox"
                    checked={form.monitorIds.includes(monitor.id)}
                    onChange={() => setForm({ ...form, monitorIds: toggleValue(form.monitorIds, monitor.id) })}
                  />
                  {monitor.name}
                </label>
              ))}
            </div>
          </div>

          <div className="field">
            <label>超时时间（毫秒）</label>
            <input type="number" min={1000} max={30000} step={500} value={form.timeoutMs} onChange={(e) => setForm({ ...form, timeoutMs: Number(e.target.value) })} />
          </div>
          <div className="field">
            <label>失败重试次数</label>
            <input type="number" min={0} max={3} value={form.retryCount} onChange={(e) => setForm({ ...form, retryCount: Number(e.target.value) })} />
          </div>

          <div className="field" style={{ gridColumn: '1/-1' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <input style={{ width: 16, height: 16 }} type="checkbox" checked={form.notifyRecovery} onChange={(e) => setForm({ ...form, notifyRecovery: e.target.checked })} />
              发送恢复通知
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 10 }}>
              <input style={{ width: 16, height: 16 }} type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
              保存后立即启用
            </label>
          </div>

          {pageError && <div className="error-banner" style={{ gridColumn: '1/-1' }}>{pageError}</div>}
          <div className="form-actions">
            <button type="button" className="secondary" onClick={() => setEditorOpen(false)}>取消</button>
            <button type="submit" disabled={saving}>{saving ? '保存中...' : '保存渠道'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={!!logChannel} title={`投递记录 · ${logChannel?.name || ''}`} onClose={() => setLogChannel(null)}>
        {loadingLogs ? (
          <div className="grid" style={{ gap: 10 }}>
            {Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton" style={{ height: 54 }} />)}
          </div>
        ) : deliveries.length === 0 ? (
          <div className="empty"><div className="empty-title">暂无投递记录</div><div className="empty-desc">点击渠道“发送测试”或等待真实告警触发。</div></div>
        ) : (
          <div className="delivery-list">
            {deliveries.map((delivery) => (
              <div key={delivery.id} className="delivery-item">
                <div className="delivery-head">
                  <StatusPill tone={delivery.success ? 'green' : 'red'}>{delivery.success ? '成功' : '失败'}</StatusPill>
                  <span className="tiny muted">{delivery.event}</span>
                  <span className="tiny muted">{delivery.attempts} 次尝试</span>
                  {delivery.duration_ms != null && <span className="tiny muted">{delivery.duration_ms}ms</span>}
                  <span className="tiny muted" style={{ marginLeft: 'auto' }}>{formatTime(delivery.created_at)}</span>
                </div>
                {delivery.response && <div className={`delivery-response ${delivery.success ? '' : 'error'}`}>{delivery.response}</div>}
              </div>
            ))}
          </div>
        )}
      </Modal>
    </>
  );
}
