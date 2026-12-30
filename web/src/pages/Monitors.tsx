import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  api,
  type Channel,
  type CheckResult,
  type Monitor,
  type MonitorStats,
} from '../api';
import { formatTime, timeAgo } from '../format';
import { LineChart } from '../Chart';
import { NotifyPicker } from '../NotifyPicker';
import { Empty, Heartbeat, Icon, Modal, StatusPill } from '../ui';
import { DomainMonitorCard } from './DomainMonitorCard';

type FormState = {
  name: string;
  url: string;
  method: 'GET' | 'HEAD';
  interval_seconds: number;
  timeout_ms: number;
  expected_status: string;
  keyword: string;
  failure_threshold: number;
  enabled: boolean;
  group_name: string;
  notifyEnabled: boolean;
  channelIds: string[];
};

const emptyForm: FormState = {
  name: '',
  url: '',
  method: 'GET',
  interval_seconds: 60,
  timeout_ms: 10000,
  expected_status: '200-399',
  keyword: '',
  failure_threshold: 3,
  enabled: true,
  group_name: 'default',
  notifyEnabled: true,
  channelIds: [],
};

function monitorStatus(m: Monitor, stats?: MonitorStats) {
  if (!m.enabled) return { tone: 'gray' as const, label: '已暂停' };
  if (!m.last_checked_at) return { tone: 'amber' as const, label: '待检测' };
  if (m.last_success === 1) {
    return { tone: 'green' as const, label: stats?.uptime != null ? `可用 ${stats.uptime}%` : '正常' };
  }
  return { tone: 'red' as const, label: '异常' };
}

function MonitorForm({
  open,
  editing,
  channels,
  groupOptions,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: Monitor | null;
  channels: Channel[];
  groupOptions: string[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const [form, setForm] = useState<FormState>(emptyForm);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editing) {
      setForm({
        name: editing.name,
        url: editing.url,
        method: editing.method || 'GET',
        interval_seconds: editing.interval_seconds,
        timeout_ms: editing.timeout_ms,
        expected_status: editing.expected_status || '200-399',
        keyword: editing.keyword || '',
        failure_threshold: editing.failure_threshold,
        enabled: !!editing.enabled,
        group_name: editing.group_name || 'default',
        notifyEnabled: editing.notifyEnabled !== false,
        channelIds: editing.channelIds || [],
      });
    } else {
      setForm(emptyForm);
    }
  }, [open, editing]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    const payload = {
      ...form,
      interval_seconds: Number(form.interval_seconds),
      timeout_ms: Number(form.timeout_ms),
      failure_threshold: Number(form.failure_threshold),
      keyword: form.keyword.trim() || null,
      group_name: form.group_name.trim() || 'default',
      notifyEnabled: form.notifyEnabled,
      channelIds: form.channelIds,
    };
    try {
      if (editing) await api.updateMonitor(editing.id, payload);
      else await api.createMonitor(payload);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} title={editing ? '编辑 HTTP 监控' : '添加 HTTP 监控'} onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        <div className="field">
          <label>名称</label>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例如：官网首页" required />
        </div>
        <div className="field">
          <label>URL</label>
          <input type="url" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://example.com" required />
        </div>
        <div className="field">
          <label>请求方法</label>
          <select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as 'GET' | 'HEAD' })}>
            <option value="GET">GET</option>
            <option value="HEAD">HEAD</option>
          </select>
        </div>
        <div className="field">
          <label>检测间隔（秒，最低 30）</label>
          <input type="number" min={30} max={3600} value={form.interval_seconds} onChange={(e) => setForm({ ...form, interval_seconds: Number(e.target.value) })} />
        </div>
        <div className="field">
          <label>超时时间（毫秒）</label>
          <input type="number" min={1000} max={30000} step={500} value={form.timeout_ms} onChange={(e) => setForm({ ...form, timeout_ms: Number(e.target.value) })} />
        </div>
        <div className="field">
          <label>连续失败阈值</label>
          <input type="number" min={1} max={20} value={form.failure_threshold} onChange={(e) => setForm({ ...form, failure_threshold: Number(e.target.value) })} />
        </div>
        <div className="field">
          <label>预期状态码</label>
          <input value={form.expected_status} onChange={(e) => setForm({ ...form, expected_status: e.target.value })} placeholder="200-399 或 200,204" />
          <span className="help">支持区间和逗号分隔，例如 200-399、200,204。</span>
        </div>
        <div className="field">
          <label>响应关键字（可选）</label>
          <input value={form.keyword} onChange={(e) => setForm({ ...form, keyword: e.target.value })} placeholder="页面中必须包含的文本" />
        </div>
        <div className="field">
          <label>分组</label>
          <input
            list="monitor-group-options"
            value={form.group_name}
            onChange={(e) => setForm({ ...form, group_name: e.target.value })}
            placeholder="default"
          />
          <datalist id="monitor-group-options">
            {groupOptions.map((name) => <option key={name} value={name} />)}
          </datalist>
        </div>
        <div className="field" style={{ gridColumn: '1/-1' }}>
          <NotifyPicker
            channels={channels}
            enabled={form.notifyEnabled}
            selectedIds={form.channelIds}
            onEnabledChange={(notifyEnabled) => setForm({ ...form, notifyEnabled })}
            onSelectedIdsChange={(channelIds) => setForm({ ...form, channelIds })}
          />
        </div>
        <div className="field" style={{ gridColumn: '1/-1' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <input style={{ width: 16, height: 16 }} type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
            保存后立即启用调度
          </label>
        </div>
        {error && <div className="error-banner" style={{ gridColumn: '1/-1' }}>{error}</div>}
        <div className="form-actions">
          <button type="button" className="secondary" onClick={onClose}>取消</button>
          <button type="submit" disabled={saving}>{saving ? '保存中...' : '保存监控'}</button>
        </div>
      </form>
    </Modal>
  );
}

export function Monitors() {
  const [items, setItems] = useState<Monitor[]>([]);
  const [statsMap, setStatsMap] = useState<Record<string, MonitorStats>>({});
  const [selectedId, setSelectedId] = useState<string>('');
  const [results, setResults] = useState<CheckResult[]>([]);
  const [detailStats, setDetailStats] = useState<MonitorStats | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState('全部');
  const [range, setRange] = useState<'1h' | '6h' | '24h'>('24h');
  const [loading, setLoading] = useState(true);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Monitor | null>(null);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const [list, stats, channelList] = await Promise.all([
      api.monitors(),
      api.monitorStatsMap('24h'),
      api.channels(),
    ]);
    setItems(list);
    setStatsMap(stats);
    setChannels(channelList);
    setSelectedId((current) => current || list[0]?.id || '');
    setLoading(false);
  }, []);

  const loadDetail = useCallback(async (id: string, selectedRange = range) => {
    if (!id) return;
    const [r, s] = await Promise.all([
      api.results(id, 1000),
      api.monitorStats(id, selectedRange),
    ]);
    const since = Date.now() + ({ '1h': 3600_000, '6h': 6 * 3600_000, '24h': 24 * 3600_000 }[selectedRange]) * -1;
    setResults(r.filter((item) => item.checked_at >= since));
    setDetailStats(s);
  }, [range]);

  useEffect(() => {
    load().catch(console.error);
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (selectedId) loadDetail(selectedId).catch(console.error);
  }, [selectedId, loadDetail]);

  useEffect(() => {
    if (!selectedId) return;
    const timer = setInterval(() => loadDetail(selectedId), 15000);
    return () => clearInterval(timer);
  }, [selectedId, loadDetail]);

  const selected = items.find((m) => m.id === selectedId) || null;
  const groupOptions = useMemo(() => {
    const set = new Set<string>();
    items.forEach((m) => set.add(m.group_name || 'default'));
    return Array.from(set).sort();
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((m) => {
      const matchGroup = groupFilter === '全部' || (m.group_name || 'default') === groupFilter;
      const matchQuery = !q || [m.name, m.url, m.group_name]
        .some((v) => String(v || '').toLowerCase().includes(q));
      return matchGroup && matchQuery;
    });
  }, [items, query, groupFilter]);

  const latencyValues = useMemo(
    () => results.map((r) => Number(r.latency_ms)).filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b),
    [results]
  );
  const p95Latency = latencyValues.length
    ? latencyValues[Math.min(latencyValues.length - 1, Math.ceil(latencyValues.length * 0.95) - 1)]
    : null;

  async function checkNow() {
    if (!selected) return;
    setChecking(true);
    setNotice('');
    try {
      const response = await api.checkMonitor(selected.id);
      const result = response.result as { success?: boolean; latencyMs?: number; error?: string };
      setNotice(result?.success ? `检测成功，耗时 ${result.latencyMs ?? '-'}ms` : `检测失败：${result?.error || '未知错误'}`);
      await Promise.all([load(), loadDetail(selected.id)]);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '检测失败');
    } finally {
      setChecking(false);
    }
  }

  async function toggleEnabled(m: Monitor) {
    await api.updateMonitor(m.id, { enabled: !m.enabled });
    await load();
  }

  async function toggleNotify(m: Monitor) {
    await api.updateMonitor(m.id, { notifyEnabled: m.notifyEnabled === false });
    await Promise.all([load(), loadDetail(m.id)]);
  }

  async function remove(m: Monitor) {
    if (!confirm(`确认删除监控「${m.name}」及其检测记录？`)) return;
    await api.deleteMonitor(m.id);
    if (selectedId === m.id) setSelectedId('');
    await load();
  }

  return (
    <>
      <div className="monitor-layout">
        <section className="panel monitor-list">
          <div className="panel-head">
            <div>
              <h3 className="panel-title">监控目标</h3>
              <p className="panel-sub">最近 24 小时心跳状态</p>
            </div>
            <button className="small" onClick={() => { setEditing(null); setEditorOpen(true); }}>
              <Icon name="plus" size={14} /> 新增
            </button>
          </div>
          <div className="list-search">
            <input placeholder="搜索名称、URL 或分组" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="filter-chips compact">
            {['全部', ...groupOptions].map((name) => (
              <button
                key={name}
                className={`filter-chip ${groupFilter === name ? 'active' : ''}`}
                onClick={() => setGroupFilter(name)}
              >
                {name}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="grid" style={{ gap: 8, padding: 6 }}>
              {Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton" style={{ height: 62 }} />)}
            </div>
          ) : filtered.length === 0 ? (
            <Empty
              icon="monitor"
              title={query ? '没有匹配目标' : '暂无 HTTP 监控'}
              description={query ? '换个关键词试试。' : '添加网站、API 或健康检查地址，持续跟踪可用性和响应时间。'}
              action={!query && <button onClick={() => setEditorOpen(true)}><Icon name="plus" size={15} /> 添加监控</button>}
            />
          ) : filtered.map((m) => {
            const status = monitorStatus(m, statsMap[m.id]);
            return (
              <button
                key={m.id}
                className={`monitor-item ${selectedId === m.id ? 'active' : ''}`}
                onClick={() => setSelectedId(m.id)}
              >
                <div className="monitor-item-top">
                  <div style={{ minWidth: 0 }}>
                    <div className="monitor-item-name">{m.name}</div>
                    <div className="monitor-item-url">{m.url}</div>
                  </div>
                  <StatusPill tone={status.tone}>{status.label}</StatusPill>
                </div>
                <Heartbeat compact items={statsMap[m.id]?.heartbeats || []} />
                <div className="monitor-item-meta">
                  <span className="group-tag">{m.group_name || 'default'}</span>
                  <span>{m.last_status_code ? `HTTP ${m.last_status_code}` : '无状态码'}</span>
                  <span>{m.last_latency_ms != null ? `${m.last_latency_ms}ms` : '-'}</span>
                  <span>{timeAgo(m.last_checked_at)}</span>
                  {m.notifyEnabled === false && <span className="muted">通知静音</span>}
                </div>
              </button>
            );
          })}
        </section>

        <section className="panel">
          {!selected ? (
            <Empty
              icon="globe"
              title="选择一个监控查看详情"
              description="左侧展示最近心跳，右侧展示可用率、响应耗时和错误记录。"
              action={<button onClick={() => { setEditing(null); setEditorOpen(true); }}><Icon name="plus" size={15} /> 添加 HTTP 监控</button>}
            />
          ) : (
            <>
              <div className="detail-hero">
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 11, flexWrap: 'wrap' }}>
                    <h2 className="detail-title">{selected.name}</h2>
                    <StatusPill tone={monitorStatus(selected, detailStats || statsMap[selected.id]).tone} pulse={!!selected.enabled && selected.last_success === 0}>
                      {monitorStatus(selected, detailStats || statsMap[selected.id]).label}
                    </StatusPill>
                  </div>
                  <div className="detail-url mono tiny">{selected.method} {selected.url}</div>
                  <div className="tiny muted" style={{ marginTop: 7 }}>
                    <span className="group-tag">{selected.group_name || 'default'}</span>
                    {' '}每 {selected.interval_seconds}s 检测 · 超时 {selected.timeout_ms}ms · 阈值 {selected.failure_threshold} 次
                    {selected.keyword ? ` · 关键字「${selected.keyword}」` : ''}
                    {selected.notifyEnabled === false ? ' · 通知已静音' : ''}
                  </div>
                  {selected.last_error && (
                    <div className="error-banner" style={{ marginTop: 12, maxWidth: 720 }}>{selected.last_error}</div>
                  )}
                  {notice && <div className="tiny" style={{ marginTop: 9, color: notice.includes('失败') ? 'var(--red-dark)' : 'var(--green-dark)' }}>{notice}</div>}
                </div>
                <div className="detail-actions">
                  <button className="secondary" disabled={checking || !selected.enabled} onClick={checkNow}>
                    <Icon name="refresh" size={15} /> {checking ? '检测中' : '立即检测'}
                  </button>
                  <button className="secondary" onClick={() => toggleEnabled(selected)}>
                    <Icon name={selected.enabled ? 'pause' : 'play'} size={15} /> {selected.enabled ? '暂停' : '启用'}
                  </button>
                  <button
                    className={`secondary ${selected.notifyEnabled === false ? 'is-muted' : ''}`}
                    onClick={() => toggleNotify(selected)}
                    title={selected.notifyEnabled === false ? '启用通知' : '静音通知'}
                  >
                    <Icon name="bell" size={15} /> {selected.notifyEnabled === false ? '通知关' : '通知开'}
                  </button>
                  <button className="secondary" onClick={() => { setEditing(selected); setEditorOpen(true); }}>
                    <Icon name="edit" size={15} /> 编辑
                  </button>
                  <button className="danger" onClick={() => remove(selected)}>
                    <Icon name="trash" size={15} /> 删除
                  </button>
                </div>
              </div>

              <div className="stat-grid">
                <div className="stat-box">
                  <div className="label">可用率</div>
                  <div className="value">{detailStats?.uptime == null ? '-' : `${detailStats.uptime}%`}</div>
                  <div className="hint">{detailStats?.success ?? 0}/{detailStats?.total ?? 0} 次成功 · {detailStats?.failed ?? 0} 次失败</div>
                </div>
                <div className="stat-box">
                  <div className="label">当前响应</div>
                  <div className="value">{selected.last_latency_ms == null ? '-' : `${selected.last_latency_ms}ms`}</div>
                  <div className="hint">{selected.last_status_code ? `HTTP ${selected.last_status_code}` : '暂无状态码'}</div>
                </div>
                <div className="stat-box">
                  <div className="label">平均响应</div>
                  <div className="value">{detailStats?.avgLatency == null ? '-' : `${detailStats.avgLatency}ms`}</div>
                  <div className="hint">最小 {detailStats?.minLatency ?? '-'}ms</div>
                </div>
                <div className="stat-box">
                  <div className="label">P95</div>
                  <div className="value">{p95Latency == null ? '-' : `${Math.round(p95Latency)}ms`}</div>
                  <div className="hint">按当前加载明细计算</div>
                </div>
                <div className="stat-box">
                  <div className="label">峰值</div>
                  <div className="value">{detailStats?.maxLatency == null ? '-' : `${detailStats.maxLatency}ms`}</div>
                  <div className="hint">统计窗口内最大耗时</div>
                </div>
                <div className="stat-box">
                  <div className="label">最近检测</div>
                  <div className="value" style={{ fontSize: 17 }}>{timeAgo(selected.last_checked_at)}</div>
                  <div className="hint">每 {selected.interval_seconds}s 自动检测</div>
                </div>
              </div>

              <DomainMonitorCard monitor={selected} />

              <div className="chart-block">
                <div className="chart-head">
                  <h4 className="chart-title">最近心跳</h4>
                  <span className="tiny muted">悬停查看检测时间与错误</span>
                </div>
                <Heartbeat items={detailStats?.heartbeats || statsMap[selected.id]?.heartbeats || []} limit={80} />
              </div>

              <div className="chart-block">
                <div className="chart-head">
                  <div>
                    <h4 className="chart-title">响应耗时趋势</h4>
                    <span className="tiny muted">悬停查看检测时间与耗时</span>
                  </div>
                  <div className="segmented">
                    {([['1h', '1小时'], ['6h', '6小时'], ['24h', '24小时']] as const).map(([value, label]) => (
                      <button key={value} className={range === value ? 'active' : ''} onClick={() => setRange(value)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <LineChart
                  data={results.map((r) => ({ timestamp: r.checked_at, value: r.latency_ms }))}
                  color={selected.last_success === 0 ? 'var(--chart-danger)' : 'var(--chart-primary)'}
                  height={240}
                  max={Math.max(100, ...results.map((r) => Number(r.latency_ms || 0)))}
                  unit="ms"
                />
              </div>

              <div className="chart-block">
                <div className="chart-head"><h4 className="chart-title">最近检测记录</h4></div>
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr><th>时间</th><th>结果</th><th>状态码</th><th>耗时</th><th>错误</th></tr>
                    </thead>
                    <tbody>
                      {results.slice(-10).reverse().map((r, i) => (
                        <tr key={`${r.checked_at}-${i}`}>
                          <td className="tiny">{formatTime(r.checked_at)}</td>
                          <td><StatusPill tone={r.success ? 'green' : 'red'}>{r.success ? '成功' : '失败'}</StatusPill></td>
                          <td>{r.status_code || '-'}</td>
                          <td>{r.latency_ms != null ? `${r.latency_ms}ms` : '-'}</td>
                          <td className="tiny muted" style={{ maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.error || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      <MonitorForm
        open={editorOpen}
        editing={editing}
        channels={channels}
        groupOptions={groupOptions}
        onClose={() => setEditorOpen(false)}
        onSaved={load}
      />
    </>
  );
}
