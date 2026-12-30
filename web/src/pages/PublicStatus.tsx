import { useCallback, useEffect, useState } from 'react';
import { api, type PublicStatusOverview } from '../api';
import { bytes, formatTime } from '../format';
import { Icon, Meter, StatusPill } from '../ui';

const CYCLE_LABELS: Record<string, string> = {
  monthly: '月付',
  quarterly: '季付',
  yearly: '年付',
  one_time: '一次性',
};

function currency(amount: number, code = 'CNY') {
  try {
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency: code,
      maximumFractionDigits: code === 'JPY' ? 0 : 2,
    }).format(amount);
  } catch {
    return `${code} ${amount}`;
  }
}

function dueLabel(ts?: number | null) {
  if (!ts) return '未设置到期日';
  const days = Math.ceil((ts - Date.now()) / 86400_000);
  if (days < 0) return `已到期 ${Math.abs(days)} 天`;
  if (days === 0) return '今天到期';
  return `${days} 天后到期`;
}

export function PublicStatus() {
  const [data, setData] = useState<PublicStatusOverview | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [needsPassword, setNeedsPassword] = useState(true);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    try {
      const overview = await api.statusOverview();
      setData(overview);
      setNeedsPassword(false);
      setError('');
    } catch (err) {
      const message = err instanceof Error ? err.message : '加载失败';
      if (message.includes('密码') || message.includes('401')) {
        setNeedsPassword(true);
      } else {
        setError(message);
      }
    }
  }, []);

  useEffect(() => {
    load().catch(console.error);
  }, [load]);

  useEffect(() => {
    if (!needsPassword) {
      const timer = setInterval(load, 30000);
      return () => clearInterval(timer);
    }
  }, [load, needsPassword]);

  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await api.statusUnlock(password);
      setPassword('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '密码错误');
    } finally {
      setLoading(false);
    }
  }

  if (needsPassword && !data) {
    return (
      <div className="public-status-wrap">
        <form className="public-status-card" onSubmit={unlock}>
          <div className="login-hero"><Icon name="monitor" size={23} /></div>
          <h1>状态页已加密</h1>
          <p className="sub">请输入访问密码查看 HTTP 拨测与账单摘要。</p>
          {error && <div className="error-banner">{error}</div>}
          <div className="field">
            <label>访问密码</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
              autoComplete="current-password"
            />
          </div>
          <button className="block" style={{ marginTop: 18 }} disabled={loading || !password}>
            {loading ? '验证中...' : '查看状态'}
          </button>
        </form>
      </div>
    );
  }

  const monitors = data?.monitors || [];
  const services = data?.services || [];
  const upCount = monitors.filter((m) => m.currentUp).length;

  return (
    <div className="public-status-wrap wide">
      <header className="public-status-header">
        <div>
          <div className="logo"><span className="logo-mark" /> EdgeProbe Status</div>
          <h1>服务状态</h1>
          <p>HTTP 拨测可用性、续费日期与流量用量摘要。</p>
        </div>
        <StatusPill tone={monitors.length && upCount === monitors.length ? 'green' : monitors.some((m) => !m.currentUp) ? 'red' : 'gray'}>
          {monitors.length ? `${upCount}/${monitors.length} 正常` : '暂无监控'}
        </StatusPill>
      </header>

      {error && <div className="error-banner">{error}</div>}

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3 className="panel-title">HTTP 拨测</h3>
            <p className="panel-sub">最近检测状态与 24 小时可用率。</p>
          </div>
        </div>
        {monitors.length === 0 ? (
          <div className="tiny muted">暂无已启用的 HTTP 监控。</div>
        ) : (
          <div className="public-monitor-list">
            {monitors.map((m) => (
              <div className="public-monitor-row" key={m.id}>
                <div className="public-monitor-name">
                  <strong>{m.name}</strong>
                  <span className="tiny muted">
                    {m.checked ? formatTime(m.lastCheckedAt) : '等待首次检测'}
                  </span>
                </div>
                <div className="public-monitor-meta">
                  <span className="num">{m.uptime24h == null ? '-' : `${m.uptime24h}%`}</span>
                  <span className="tiny muted">{m.latencyMs != null ? `${m.latencyMs}ms` : '-'}</span>
                  <StatusPill tone={!m.checked ? 'gray' : m.currentUp ? 'green' : 'red'}>
                    {!m.checked ? '待检测' : m.currentUp ? '正常' : '异常'}
                  </StatusPill>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {services.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3 className="panel-title">账单与流量</h3>
              <p className="panel-sub">仅展示已手动填写的信息。</p>
            </div>
          </div>
          <div className="service-grid">
            {services.map((s) => {
              const percent = s.trafficQuotaBytes && s.trafficUsedBytes
                ? Math.min(100, s.trafficUsedBytes / s.trafficQuotaBytes * 100)
                : null;
              return (
                <div className="service-block public-service-card" key={s.serverId}>
                  <div className="service-label">{s.name}</div>
                  {s.billingAmount != null && (
                    <div className="billing-amount">
                      {currency(s.billingAmount, s.billingCurrency)}
                      <span className="billing-cycle">/ {CYCLE_LABELS[s.billingCycle || 'monthly'] || '周期'}</span>
                    </div>
                  )}
                  {s.dueAt && (
                    <div className="service-meta">
                      <span className="due-tag">{dueLabel(s.dueAt)}</span>
                      {s.autoRenew && <span className="renew-tag">自动续费</span>}
                    </div>
                  )}
                  {s.trafficQuotaBytes && (
                    <div className="public-traffic">
                      <div className="tiny muted">
                        流量 {bytes(s.trafficUsedBytes)} / {bytes(s.trafficQuotaBytes)}
                        {percent != null ? ` · ${percent.toFixed(1)}%` : ''}
                      </div>
                      <Meter value={percent} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <footer className="public-status-footer tiny muted">
        更新时间 {data ? formatTime(data.generatedAt) : '-'}
      </footer>
    </div>
  );
}
