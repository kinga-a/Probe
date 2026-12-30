import { useEffect, useMemo, useState } from 'react';
import { api, type DomainAsset, type Monitor } from '../api';
import { Icon, Modal } from '../ui';

type FormState = {
  domain: string;
  registrar: string;
  registrarDate: string;
  amount: string;
  currency: string;
  cycle: DomainAsset['renewalCycle'];
  autoRenew: boolean;
  reminderDays: number;
  certDate: string;
  certIssuer: string;
  note: string;
};

const cycleLabels: Record<string, string> = {
  monthly: '每月续费',
  quarterly: '每季续费',
  yearly: '每年续费',
  one_time: '一次性费用',
};

function dateInputValue(timestamp?: number | null): string {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function endOfDayTimestamp(value: string): number | null {
  if (!value) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day, 23, 59, 59).getTime();
}

function hostFromUrl(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function formatDate(timestamp?: number | null): string {
  if (!timestamp) return '未设置';
  return new Date(timestamp).toLocaleDateString('zh-CN');
}

function expiryTag(timestamp: number | null | undefined, reminderDays = 30) {
  if (!timestamp) return null;
  const now = Date.now();
  const days = Math.ceil((timestamp - now) / 86400_000);

  if (timestamp < now) {
    const overdueDays = Math.max(1, Math.abs(days));
    return { className: 'danger', text: `已过期 ${overdueDays} 天` };
  }
  if (days <= Math.min(7, reminderDays)) {
    return { className: 'danger', text: `${days} 天后到期` };
  }
  if (days <= reminderDays) {
    return { className: 'warning', text: `${days} 天后到期` };
  }
  return { className: '', text: `${days} 天后到期` };
}

function amountText(asset: DomainAsset): string {
  if (asset.renewalAmount == null) return '续费金额未填写';
  try {
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency: asset.renewalCurrency || 'CNY',
      maximumFractionDigits: 2,
    }).format(asset.renewalAmount);
  } catch {
    return `${asset.renewalCurrency || 'CNY'} ${asset.renewalAmount}`;
  }
}

function formFromAsset(asset?: DomainAsset | null, fallbackDomain = ''): FormState {
  return {
    domain: asset?.domain || fallbackDomain,
    registrar: asset?.registrar || '',
    registrarDate: dateInputValue(asset?.registrarExpiresAt),
    amount: asset?.renewalAmount == null ? '' : String(asset.renewalAmount),
    currency: asset?.renewalCurrency || 'CNY',
    cycle: asset?.renewalCycle || 'yearly',
    autoRenew: !!asset?.autoRenew,
    reminderDays: asset?.reminderDays ?? 30,
    certDate: dateInputValue(asset?.certExpiresAt),
    certIssuer: asset?.certIssuer || '',
    note: asset?.note || '',
  };
}

export function DomainMonitorCard({ monitor }: { monitor: Monitor }) {
  const [assets, setAssets] = useState<DomainAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<DomainAsset | null>(null);
  const [form, setForm] = useState<FormState>(() => formFromAsset());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const host = useMemo(() => hostFromUrl(monitor.url), [monitor.url]);

  const load = async () => {
    setLoading(true);
    try {
      const all = await api.domains();
      setAssets(all);
    } catch (e) {
      setError(e instanceof Error ? e.message : '域名资产加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [monitor.id]);

  const linkedAssets = useMemo(() => {
    return assets.filter((asset) => {
      if (asset.monitorId === monitor.id) return true;
      if (!host) return false;
      return asset.domain === host || host.endsWith(`.${asset.domain}`);
    });
  }, [assets, host, monitor.id]);

  const openCreate = () => {
    setEditing(null);
    setError('');
    const fallback = host.startsWith('www.') ? host.slice(4) : host;
    setForm(formFromAsset(null, fallback));
    setEditorOpen(true);
  };

  const openEdit = (asset: DomainAsset) => {
    setEditing(asset);
    setError('');
    setForm(formFromAsset(asset));
    setEditorOpen(true);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.domain.trim()) {
      setError('请填写域名');
      return;
    }

    setSaving(true);
    setError('');
    const payload = {
      domain: form.domain.trim().toLowerCase(),
      registrar: form.registrar.trim() || null,
      registrarExpiresAt: endOfDayTimestamp(form.registrarDate),
      renewalAmount: form.amount === '' ? null : Number(form.amount),
      renewalCurrency: form.currency,
      renewalCycle: form.cycle,
      autoRenew: form.autoRenew,
      reminderDays: Number(form.reminderDays) || 30,
      certExpiresAt: endOfDayTimestamp(form.certDate),
      certIssuer: form.certIssuer.trim() || null,
      note: form.note.trim() || null,
      monitorId: monitor.id,
    };

    try {
      if (editing) {
        await api.updateDomain(editing.id, payload);
      } else {
        await api.createDomain(payload);
      }
      setEditorOpen(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (asset: DomainAsset) => {
    if (!window.confirm(`确定删除域名「${asset.domain}」的资产档案吗？历史告警记录会保留。`)) return;
    try {
      await api.deleteDomain(asset.id);
      setEditorOpen(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败');
    }
  };

  return (
    <div className="chart-block domain-panel">
      <div className="chart-head">
        <div>
          <h4 className="chart-title">域名与证书</h4>
          <span className="tiny muted">手动维护注册到期、续费金额和 HTTPS 证书有效期，到期前进入告警中心。</span>
        </div>
        <button className="secondary" onClick={openCreate}>
          <Icon name="plus" size={15} /> 添加域名档案
        </button>
      </div>

      {error && !editorOpen && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}

      {loading ? (
        <div className="tiny muted">加载域名资产中...</div>
      ) : linkedAssets.length === 0 ? (
        <div className="domain-empty">
          <div>
            <strong>还没有关联的域名档案</strong>
            <p className="tiny muted">可记录注册商到期日、续费价格、证书到期时间；第一期不会自动查询 WHOIS 或证书。</p>
          </div>
          <button className="secondary" onClick={openCreate}>添加 {host || '域名'}</button>
        </div>
      ) : (
        <div className="service-grid">
          {linkedAssets.map((asset) => {
            const domainTag = expiryTag(asset.registrarExpiresAt, asset.reminderDays);
            const certTag = expiryTag(asset.certExpiresAt, Math.max(asset.reminderDays ?? 30, 21));
            return (
              <div className="service-block domain-asset-card" key={asset.id}>
                <div className="service-label">
                  <span className="domain-name">{asset.domain}</span>
                  <button className="icon-text-button" onClick={() => openEdit(asset)} title="编辑域名资产">
                    <Icon name="edit" size={14} /> 编辑
                  </button>
                </div>
                <div className="billing-amount">{amountText(asset)}</div>
                <div className="service-meta">
                  <span className="renew-tag">{cycleLabels[asset.renewalCycle || 'yearly']}</span>
                  {asset.autoRenew && <span className="renew-tag">自动续费</span>}
                  {asset.registrar && <span className="due-tag">{asset.registrar}</span>}
                </div>
                <dl className="domain-facts">
                  <div>
                    <dt>域名到期</dt>
                    <dd>
                      <span>{formatDate(asset.registrarExpiresAt)}</span>
                      {domainTag && <span className={`due-tag ${domainTag.className}`}>{domainTag.text}</span>}
                    </dd>
                  </div>
                  <div>
                    <dt>证书到期</dt>
                    <dd>
                      <span>{formatDate(asset.certExpiresAt)}</span>
                      {certTag && <span className={`due-tag ${certTag.className}`}>{certTag.text}</span>}
                    </dd>
                  </div>
                  {asset.certIssuer && (
                    <div>
                      <dt>证书颁发者</dt>
                      <dd>{asset.certIssuer}</dd>
                    </div>
                  )}
                </dl>
                {asset.note && <div className="service-note">{asset.note}</div>}
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={editorOpen}
        title={editing ? `编辑 ${editing.domain}` : '添加域名资产'}
        onClose={() => setEditorOpen(false)}
      >
        <form className="form-grid" onSubmit={submit}>
          <div className="field">
            <label>域名</label>
            <input
              value={form.domain}
              onChange={(e) => setForm({ ...form, domain: e.target.value })}
              placeholder="example.com"
              required
            />
          </div>
          <div className="field">
            <label>注册商</label>
            <input
              value={form.registrar}
              onChange={(e) => setForm({ ...form, registrar: e.target.value })}
              placeholder="例如 Cloudflare、阿里云、腾讯云"
            />
          </div>
          <div className="field">
            <label>域名到期日</label>
            <input
              type="date"
              value={form.registrarDate}
              onChange={(e) => setForm({ ...form, registrarDate: e.target.value })}
            />
          </div>
          <div className="field">
            <label>证书到期日</label>
            <input
              type="date"
              value={form.certDate}
              onChange={(e) => setForm({ ...form, certDate: e.target.value })}
            />
          </div>
          <div className="field">
            <label>续费金额</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              placeholder="例如 68.00"
            />
          </div>
          <div className="field">
            <label>币种</label>
            <select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
              <option value="CNY">CNY 人民币</option>
              <option value="USD">USD 美元</option>
              <option value="EUR">EUR 欧元</option>
              <option value="HKD">HKD 港币</option>
              <option value="JPY">JPY 日元</option>
            </select>
          </div>
          <div className="field">
            <label>续费周期</label>
            <select
              value={form.cycle}
              onChange={(e) => setForm({ ...form, cycle: e.target.value as FormState['cycle'] })}
            >
              <option value="yearly">按年</option>
              <option value="monthly">按月</option>
              <option value="quarterly">按季</option>
              <option value="one_time">一次性</option>
            </select>
          </div>
          <div className="field">
            <label>提前提醒天数</label>
            <input
              type="number"
              min="0"
              max="365"
              value={form.reminderDays}
              onChange={(e) => setForm({ ...form, reminderDays: Number(e.target.value) })}
            />
          </div>
          <div className="field">
            <label>证书颁发者</label>
            <input
              value={form.certIssuer}
              onChange={(e) => setForm({ ...form, certIssuer: e.target.value })}
              placeholder="例如 Let's Encrypt、Cloudflare"
            />
          </div>
          <div className="field checkbox-row" style={{ alignSelf: 'end', paddingBottom: 10 }}>
            <label>
              <input
                type="checkbox"
                checked={form.autoRenew}
                onChange={(e) => setForm({ ...form, autoRenew: e.target.checked })}
              />
              已开启自动续费
            </label>
          </div>
          <div className="field" style={{ gridColumn: '1/-1' }}>
            <label>备注</label>
            <textarea
              rows={3}
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
              placeholder="续费账号、DNS 托管、证书签发方式等可选信息"
            />
          </div>

          {error && <div className="error-banner" style={{ gridColumn: '1/-1' }}>{error}</div>}

          <div className="form-actions">
            {editing && (
              <button type="button" className="danger domain-delete-button" onClick={() => void remove(editing)}>
                <Icon name="trash" size={15} /> 删除
              </button>
            )}
            <button type="button" className="secondary" onClick={() => setEditorOpen(false)}>取消</button>
            <button type="submit" disabled={saving}>{saving ? '保存中...' : '保存域名档案'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
