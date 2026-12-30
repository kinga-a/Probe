import { useCallback, useEffect, useState } from 'react';
import { api, type AlertEvent, type GlobalStats, type Monitor, type Server } from '../api';
import { bps, formatTime, percent, timeAgo, uptime } from '../format';
import { LineChart } from '../Chart';
import { Empty, Icon, Kpi, Meter, StatusPill, TokenPanel } from '../ui';
import { ServerServiceSection } from './ServerService';

const OFFLINE_MS = 180_000;

export function isOnline(server: Server) {
  return !!server.last_seen_at && Date.now() - server.last_seen_at < OFFLINE_MS;
}

export function Overview() {
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [alerts, setAlerts] = useState<AlertEvent[]>([]);
  const [stats, setStats] = useState<GlobalStats | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const [monitorList, alertList, globalStats] = await Promise.all([
        api.monitors(),
        api.alerts('firing'),
        api.stats(),
      ]);
      setMonitors(monitorList);
      setAlerts(alertList);
      setStats(globalStats);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load().catch(console.error);
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <>
      <div className="kpi-grid">
        <Kpi
          label="服务器在线"
          value={`${stats?.online ?? 0}/${stats?.serverTotal ?? 0}`}
          hint={stats?.offline ? `${stats.offline} 台需要关注` : '所有上报服务器正常'}
          icon="server"
          tone={stats?.offline ? 'red' : 'green'}
        />
        <Kpi
          label="HTTP 拨测"
          value={`${stats?.monitorUp ?? 0}/${stats?.monitorEnabled ?? stats?.monitorTotal ?? 0}`}
          hint={stats?.monitorDown ? `${stats.monitorDown} 个目标失败` : '启用目标均为正常状态'}
          icon="monitor"
          tone={stats?.monitorDown ? 'red' : 'green'}
        />
        <Kpi
          label="活动告警"
          value={stats?.activeAlerts ?? alerts.length}
          hint="离线、资源阈值与拨测失败"
          icon="alert"
          tone={(stats?.activeAlerts ?? alerts.length) > 0 ? 'red' : 'blue'}
        />
        <Kpi
          label="平均响应延迟"
          value={stats?.avgLatency == null ? '-' : `${stats.avgLatency}ms`}
          hint="基于最近一次 HTTP 检测"
          icon="refresh"
          tone="violet"
        />
      </div>

      {loading ? (
        <div className="overview-grid">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="panel" style={{ minHeight: 280 }}>
              <div className="skeleton" style={{ height: 22, width: 160, marginBottom: 18 }} />
              <div className="grid" style={{ gap: 12 }}>
                {Array.from({ length: 4 }).map((__, j) => <div key={j} className="skeleton" style={{ height: 54 }} />)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="overview-grid">
          <section className="panel">
            <div className="panel-head">
              <div>
                <h3 className="panel-title">活动告警</h3>
                <p className="panel-sub">最近未恢复事件；完整记录请进入告警中心。</p>
              </div>
            </div>
            {alerts.length === 0 ? (
              <Empty icon="check" title="当前没有活动告警" description="离线、资源阈值和拨测失败会显示在这里。" />
            ) : (
              <div className="grid" style={{ gap: 10 }}>
                {alerts.slice(0, 8).map((alert) => (
                  <div key={alert.id} className="alert-card" style={{ gridTemplateColumns: '34px 1fr' }}>
                    <div className="alert-icon"><Icon name="alert" size={17} /></div>
                    <div>
                      <div className="alert-title" style={{ fontSize: 13.5 }}>{alert.title}</div>
                      <div className="tiny muted" style={{ lineHeight: 1.6 }}>{alert.message}</div>
                      <div className="tiny muted" style={{ marginTop: 5 }}>{timeAgo(alert.started_at)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="panel">
            <div className="panel-head">
              <div>
                <h3 className="panel-title">HTTP 拨测</h3>
                <p className="panel-sub">最近检测状态；详情和图表请进入 HTTP 拨测。</p>
              </div>
            </div>
            {monitors.length === 0 ? (
              <Empty icon="monitor" title="暂无 HTTP 监控" description="可在 HTTP 拨测页面添加网站或 API。" />
            ) : (
              <div className="grid" style={{ gap: 9 }}>
                {monitors.slice(0, 8).map((monitor) => {
                  const checked = !!monitor.last_checked_at;
                  const ok = monitor.last_success === 1;
                  return (
                    <div
                      key={monitor.id}
                      style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div
                          className="primary-cell"
                          style={{
                            fontSize: 13.5,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {monitor.name}
                        </div>
                        <div
                          className="tiny muted"
                          style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                        >
                          {monitor.url}
                        </div>
                      </div>
                      <StatusPill tone={!checked ? 'gray' : ok ? 'green' : 'red'}>
                        {!checked ? '待检测' : ok ? `${monitor.last_latency_ms ?? 0}ms` : '失败'}
                      </StatusPill>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function ChartCard({ title, value, data, color, dataKey, max }: {
  title: string;
  value: string;
  data: any[];
  color: string;
  dataKey: string;
  max?: number;
}) {
  return (
    <section className="panel chart-block">
      <div className="chart-head">
        <div>
          <h4 className="chart-title">{title}</h4>
          <div className="tiny muted" style={{ marginTop: 3 }}>{value}</div>
        </div>
      </div>
      <LineChart
        data={data.map((p) => ({ timestamp: p.timestamp, value: p[dataKey] }))}
        color={color}
        max={max}
      />
    </section>
  );
}

export function ServerDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const [server, setServer] = useState<Server | null>(null);
  const [points, setPoints] = useState<any[]>([]);
  const [range, setRange] = useState('24h');
  const [token, setToken] = useState('');

  const load = useCallback(async () => {
    const [list, metrics] = await Promise.all([api.servers(), api.metrics(id, range)]);
    setServer(list.find((s) => s.id === id) || null);
    setPoints(metrics);
  }, [id, range]);

  useEffect(() => {
    load().catch(console.error);
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [load]);

  if (!server) {
    return (
      <section className="panel">
        <Empty title="加载中或服务器不存在" action={<button className="secondary" onClick={onBack}>返回总览</button>} />
      </section>
    );
  }

  const online = isOnline(server);

  return (
    <>
      <button className="secondary small back-link" onClick={onBack}><Icon name="arrow" size={14} /> 返回列表</button>

      {token && <TokenPanel token={token} onClose={() => setToken('')} />}

      <section className="panel">
        <div className="detail-hero">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <h2 className="detail-title">{server.name}</h2>
              <StatusPill tone={online ? 'green' : 'red'} pulse={online}>{online ? '在线' : '离线'}</StatusPill>
            </div>
            <div className="detail-url">
              {server.hostname || '未知主机'} · {[server.os, server.arch].filter(Boolean).join(' / ') || '系统信息待上报'}
            </div>
            <div className="tiny muted" style={{ marginTop: 8 }}>
              最近上报 {formatTime(server.last_seen_at)}（{timeAgo(server.last_seen_at)}） · Agent {server.agent_version || '未知版本'}
            </div>
          </div>
          <div className="detail-actions">
            <div className="segmented">
              {[['1h', '1小时'], ['6h', '6小时'], ['24h', '24小时'], ['7d', '7天']].map(([v, label]) => (
                <button key={v} className={range === v ? 'active' : ''} onClick={() => setRange(v)}>{label}</button>
              ))}
            </div>
            <button className="secondary" onClick={async () => setToken((await api.resetToken(id)).token)}>
              <Icon name="refresh" size={15} /> 重置 Token
            </button>
            <button className="danger" onClick={async () => {
              if (confirm('确认删除该服务器及其指标？')) {
                await api.deleteServer(id);
                onBack();
              }
            }}>
              <Icon name="trash" size={15} /> 删除
            </button>
          </div>
        </div>

        <div className="stat-grid">
          <div className="stat-box">
            <div className="label">CPU 使用率</div>
            <div className="value">{percent(server.cpu_percent)}</div>
            <Meter value={server.cpu_percent} />
          </div>
          <div className="stat-box">
            <div className="label">内存使用率</div>
            <div className="value">{percent(server.memory_percent)}</div>
            <Meter value={server.memory_percent} />
          </div>
          <div className="stat-box">
            <div className="label">磁盘使用率</div>
            <div className="value">{percent(server.disk_percent)}</div>
            <Meter value={server.disk_percent} />
          </div>
          <div className="stat-box">
            <div className="label">网络 / 运行时间</div>
            <div className="value" style={{ fontSize: 16, lineHeight: 1.5 }}>
              ↓ {bps(server.net_rx_bps)}<br />↑ {bps(server.net_tx_bps)}
            </div>
            <div className="hint">运行 {uptime(server.uptime_seconds)} · 负载 {server.load_1?.toFixed(2) ?? '-'}</div>
          </div>
        </div>
      </section>

      <ServerServiceSection serverId={id} />

      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))' }}>
        <ChartCard title="CPU 使用率" value={percent(server.cpu_percent)} data={points} dataKey="cpu_percent" color="var(--chart-cpu)" max={100} />
        <ChartCard title="内存使用率" value={percent(server.memory_percent)} data={points} dataKey="memory_percent" color="var(--chart-memory)" max={100} />
        <ChartCard title="磁盘使用率" value={percent(server.disk_percent)} data={points} dataKey="disk_percent" color="var(--chart-disk)" max={100} />
        <ChartCard title="下载速率" value={bps(server.net_rx_bps)} data={points} dataKey="net_rx_bps" color="var(--chart-download)" />
        <ChartCard title="上传速率" value={bps(server.net_tx_bps)} data={points} dataKey="net_tx_bps" color="var(--chart-upload)" />
        <ChartCard title="1 分钟负载" value={server.load_1?.toFixed(2) ?? '-'} data={points} dataKey="load_1" color="var(--chart-danger)" />
      </div>
    </>
  );
}
