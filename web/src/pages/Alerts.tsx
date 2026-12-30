import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type AlertEvent, type Delivery } from '../api';
import { formatTime } from '../format';
import { Empty, Icon, Modal, StatusPill } from '../ui';

type Filter = 'all' | 'firing' | 'resolved';

const typeName: Record<string, string> = {
  server_offline: '服务器离线',
  resource_high: '资源阈值',
  http_down: 'HTTP 拨测',
  billing_due: '账单到期',
  billing_overdue: '账单逾期',
  traffic_quota: '流量阈值',
  domain_due: '域名到期',
  domain_overdue: '域名逾期',
  cert_due: '证书到期',
  cert_expired: '证书过期',
};

export function Alerts() {
  const [items, setItems] = useState<AlertEvent[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [loading, setLoading] = useState(true);
  const [logAlert, setLogAlert] = useState<AlertEvent | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const load = useCallback(async () => {
    const data = await api.alerts(filter === 'all' ? undefined : filter);
    setItems(data);
    setLoading(false);
  }, [filter]);

  useEffect(() => {
    setLoading(true);
    load().catch(console.error);
  }, [load]);

  useEffect(() => {
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [load]);

  const counts = useMemo(() => ({
    firing: items.filter((a) => a.status === 'firing').length,
    resolved: items.filter((a) => a.status === 'resolved').length,
  }), [items]);

  async function openLogs(alert: AlertEvent) {
    setLogAlert(alert);
    setLoadingLogs(true);
    setDeliveries([]);
    try {
      setDeliveries(await api.deliveries({ alertId: alert.id, limit: 80 }));
    } finally {
      setLoadingLogs(false);
    }
  }

  return (
    <>
      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="panel-head" style={{ marginBottom: 0 }}>
          <div>
            <h3 className="panel-title">告警事件</h3>
            <p className="panel-sub">离线、CPU/内存/磁盘阈值和 HTTP 连续失败会自动去重，恢复后更新状态。</p>
          </div>
          <div className="segmented">
            {([['all', '全部'], ['firing', `告警中 ${filter === 'all' ? '' : counts.firing}`], ['resolved', '已恢复']] as [Filter, string][]).map(([key, label]) => (
              <button key={key} className={filter === key ? 'active' : ''} onClick={() => setFilter(key)}>{label}</button>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="panel grid" style={{ gap: 12 }}>
          {Array.from({ length: 3 }).map((_, i) => <div key={i} className="skeleton" style={{ height: 76 }} />)}
        </div>
      ) : items.length === 0 ? (
        <section className="panel">
          <Empty
            icon="bell"
            title={filter === 'firing' ? '没有正在触发的告警' : '暂无告警记录'}
            description="系统会按阈值和连续失败次数生成告警，并在恢复后自动关闭。"
          />
        </section>
      ) : (
        <div className="alert-list">
          {items.map((a) => {
            const firing = a.status === 'firing';
            let context: Record<string, unknown> | null = null;
            try {
              context = a.context_json ? JSON.parse(a.context_json) : null;
            } catch {
              context = null;
            }
            return (
              <section key={a.id} className={`panel alert-card ${firing ? '' : 'resolved'}`}>
                <div className="alert-icon">
                  <Icon name={firing ? 'alert' : 'check'} size={19} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div className="alert-title">{a.title}</div>
                  <div className="alert-message">{a.message}</div>
                  <div className="alert-meta">
                    <StatusPill tone={firing ? 'red' : 'green'}>{firing ? '告警中' : '已恢复'}</StatusPill>
                    <span>{typeName[a.type] || a.type}</span>
                    <span>开始：{formatTime(a.started_at)}</span>
                    {a.resolved_at && <span>恢复：{formatTime(a.resolved_at)}</span>}
                    {context?.url ? <span className="mono">{String(context.url)}</span> : null}
                  </div>
                </div>
                <div className="alert-actions">
                  <button className="secondary small" onClick={() => openLogs(a)}>投递记录</button>
                  {firing && (
                    <button className="secondary small" onClick={async () => {
                      await api.resolveAlert(a.id);
                      await load();
                    }}>
                      标记恢复
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <Modal open={!!logAlert} title={`投递记录 · ${logAlert?.title || ''}`} onClose={() => setLogAlert(null)}>
        {loadingLogs ? (
          <div className="grid" style={{ gap: 10 }}>
            {Array.from({ length: 3 }).map((_, i) => <div key={i} className="skeleton" style={{ height: 58 }} />)}
          </div>
        ) : deliveries.length === 0 ? (
          <div className="empty">
            <div className="empty-title">没有投递记录</div>
            <div className="empty-desc">该告警可能被渠道过滤、关闭恢复通知，或尚未触发发送。</div>
          </div>
        ) : (
          <div className="delivery-list">
            {deliveries.map((d) => (
              <div key={d.id} className="delivery-item">
                <div className="delivery-head">
                  <StatusPill tone={d.success ? 'green' : 'red'}>{d.success ? '成功' : '失败'}</StatusPill>
                  <span className="tiny muted">{d.channel_name || d.channel_type || '未知渠道'}</span>
                  <span className="tiny muted">{d.event}</span>
                  <span className="tiny muted">{d.attempts} 次</span>
                  {d.duration_ms != null && <span className="tiny muted">{d.duration_ms}ms</span>}
                  <span className="tiny muted" style={{ marginLeft: 'auto' }}>{formatTime(d.created_at)}</span>
                </div>
                {d.response && <div className={`delivery-response ${d.success ? '' : 'error'}`}>{d.response}</div>}
              </div>
            ))}
          </div>
        )}
      </Modal>
    </>
  );
}
