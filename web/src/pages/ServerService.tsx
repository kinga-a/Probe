import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type ServiceInfo, type ServiceInfoResponse } from '../api';
import { bytes, formatTime } from '../format';
import { Icon, Meter, Modal } from '../ui';

const CURRENCIES = [
  ['CNY', '¥ 人民币'],
  ['JPY', 'JP¥ 日元'],
  ['USD', '$ 美元'],
  ['HKD', 'HK$ 港币'],
  ['EUR', '€ 欧元'],
];

const CYCLES: Array<[string, string]> = [
  ['monthly', '月付'],
  ['quarterly', '季付'],
  ['yearly', '年付'],
  ['one_time', '一次性'],
];

function formatCurrency(amount?: number | null, currency = 'CNY') {
  if (amount === undefined || amount === null || Number.isNaN(amount)) return '-';
  try {
    return new Intl.NumberFormat('zh-CN', {
      style: 'currency',
      currency,
      maximumFractionDigits: currency === 'JPY' ? 0 : 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount}`;
  }
}

function toDateInput(ts?: number | null) {
  if (!ts) return '';
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dateToEndOfDay(value: string) {
  if (!value) return null;
  return new Date(`${value}T23:59:59`).getTime();
}

function bytesToUnit(value?: number | null) {
  if (!value) return { value: '', unit: 'TB' };
  if (value >= 1024 ** 4) return { value: (value / 1024 ** 4).toFixed(2), unit: 'TB' };
  if (value >= 1024 ** 3) return { value: (value / 1024 ** 3).toFixed(1), unit: 'GB' };
  return { value: String(value), unit: 'B' };
}

function unitToBytes(value: string, unit: string) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  const base = unit === 'TB' ? 1024 ** 4 : unit === 'GB' ? 1024 ** 3 : 1;
  return Math.round(n * base);
}

function daysUntil(ts?: number | null) {
  if (!ts) return null;
  return Math.ceil((ts - Date.now()) / 86400_000);
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="info-row">
      <dt>{label}</dt>
      <dd>{value || <span className="muted">-</span>}</dd>
    </div>
  );
}

function ServiceForm({
  serverId,
  initial,
  onClose,
  onSaved,
}: {
  serverId: string;
  initial: ServiceInfo | null;
  onClose: () => void;
  onSaved: (service: ServiceInfo) => void;
}) {
  const quota = bytesToUnit(initial?.trafficQuotaBytes);
  const used = bytesToUnit(initial?.trafficUsedBytes);
  const [form, setForm] = useState({
    provider: initial?.provider || '',
    billingAmount: initial?.billingAmount?.toString() || '',
    billingCurrency: initial?.billingCurrency || 'CNY',
    billingCycle: initial?.billingCycle || 'monthly',
    dueDate: toDateInput(initial?.dueAt),
    reminderDays: String(initial?.reminderDays ?? 7),
    autoRenew: !!initial?.autoRenew,
    billingNote: initial?.billingNote || '',
    quotaValue: quota.value,
    quotaUnit: quota.unit,
    usedValue: used.value,
    usedUnit: used.unit,
    trafficResetDay: String(initial?.trafficResetDay ?? 1),
    trafficMode: initial?.trafficMode || 'both',
    trafficAlertPercent: String(initial?.trafficAlertPercent ?? 85),
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const update = (key: keyof typeof form, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload: ServiceInfo = {
        provider: form.provider.trim() || null,
        billingAmount: form.billingAmount === '' ? null : Number(form.billingAmount),
        billingCurrency: form.billingCurrency,
        billingCycle: form.billingCycle,
        dueAt: dateToEndOfDay(form.dueDate),
        reminderDays: Number(form.reminderDays),
        autoRenew: form.autoRenew,
        billingNote: form.billingNote.trim() || null,
        trafficQuotaBytes: unitToBytes(form.quotaValue, form.quotaUnit),
        trafficUsedBytes: unitToBytes(form.usedValue, form.usedUnit),
        trafficResetDay: Number(form.trafficResetDay),
        trafficMode: form.trafficMode as ServiceInfo['trafficMode'],
        trafficAlertPercent: Number(form.trafficAlertPercent),
      };
      const { service } = await api.saveServiceInfo(serverId, payload);
      onSaved(service);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open title="账单、到期与流量" onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        {error && <div className="error-banner">{error}</div>}

        <div className="field">
          <label>厂商 / 线路备注</label>
          <input value={form.provider} onChange={(e) => update('provider', e.target.value)} placeholder="例如 Equinix Tokyo" />
        </div>
        <div className="field">
          <label>费用金额</label>
          <input
            type="number"
            min="0"
            step="0.01"
            value={form.billingAmount}
            onChange={(e) => update('billingAmount', e.target.value)}
            placeholder="不填写则不展示金额"
          />
        </div>
        <div className="field">
          <label>币种</label>
          <select value={form.billingCurrency} onChange={(e) => update('billingCurrency', e.target.value)}>
            {CURRENCIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="field">
          <label>计费周期</label>
          <select value={form.billingCycle} onChange={(e) => update('billingCycle', e.target.value)}>
            {CYCLES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="field">
          <label>到期 / 下次续费日期</label>
          <input type="date" value={form.dueDate} onChange={(e) => update('dueDate', e.target.value)} />
        </div>
        <div className="field">
          <label>提前提醒天数</label>
          <input
            type="number"
            min="0"
            max="365"
            value={form.reminderDays}
            onChange={(e) => update('reminderDays', e.target.value)}
          />
        </div>

        <div className="field checkbox-row">
          <label>
            <input type="checkbox" checked={form.autoRenew} onChange={(e) => update('autoRenew', e.target.checked)} />
            已开启自动续费
          </label>
        </div>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>备注</label>
          <input value={form.billingNote} onChange={(e) => update('billingNote', e.target.value)} placeholder="可选" />
        </div>

        <div className="form-section-title">月流量配额</div>
        <div className="field">
          <label>配额</label>
          <div className="input-unit">
            <input value={form.quotaValue} onChange={(e) => update('quotaValue', e.target.value)} placeholder="例如 4" />
            <select value={form.quotaUnit} onChange={(e) => update('quotaUnit', e.target.value)}>
              <option value="TB">TB</option>
              <option value="GB">GB</option>
            </select>
          </div>
        </div>
        <div className="field">
          <label>当前已用流量</label>
          <div className="input-unit">
            <input value={form.usedValue} onChange={(e) => update('usedValue', e.target.value)} placeholder="手动更新" />
            <select value={form.usedUnit} onChange={(e) => update('usedUnit', e.target.value)}>
              <option value="TB">TB</option>
              <option value="GB">GB</option>
            </select>
          </div>
        </div>
        <div className="field">
          <label>每月重置日</label>
          <input
            type="number"
            min="1"
            max="28"
            value={form.trafficResetDay}
            onChange={(e) => update('trafficResetDay', e.target.value)}
          />
        </div>
        <div className="field">
          <label>统计方向</label>
          <select value={form.trafficMode} onChange={(e) => update('trafficMode', e.target.value)}>
            <option value="both">双向统计</option>
            <option value="inbound">仅入站</option>
            <option value="outbound">仅出站</option>
          </select>
        </div>
        <div className="field">
          <label>告警阈值（%）</label>
          <input
            type="number"
            min="1"
            max="100"
            value={form.trafficAlertPercent}
            onChange={(e) => update('trafficAlertPercent', e.target.value)}
          />
        </div>

        <div className="modal-actions" style={{ gridColumn: '1 / -1' }}>
          <button type="button" className="secondary" onClick={onClose}>取消</button>
          <button type="submit" disabled={saving}>{saving ? '保存中...' : '保存'}</button>
        </div>
      </form>
    </Modal>
  );
}

export function ServerServiceSection({ serverId }: { serverId: string }) {
  const [data, setData] = useState<ServiceInfoResponse | null>(null);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    setData(await api.serviceInfo(serverId));
  }, [serverId]);

  useEffect(() => {
    load().catch(console.error);
  }, [load]);

  const info = data?.service || null;
  const inventory = data?.inventory || null;
  const disks = data?.disks || [];
  const days = daysUntil(info?.dueAt);
  const trafficPercent = useMemo(() => {
    if (!info?.trafficQuotaBytes || !info.trafficUsedBytes) return null;
    return Math.min(100, info.trafficUsedBytes / info.trafficQuotaBytes * 100);
  }, [info]);

  const dueTone = days === null ? '' : days < 0 ? 'danger' : days <= (info?.reminderDays ?? 7) ? 'warning' : '';

  return (
    <>
      <div className="detail-info-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3 className="panel-title">磁盘详情</h3>
              <p className="panel-sub">Agent 上报的挂载点与容量使用情况。</p>
            </div>
          </div>
          {disks.length === 0 ? (
            <div className="tiny muted">升级到 Agent v0.3.0 后展示多挂载点详情；旧版本仍可查看顶部根磁盘使用率。</div>
          ) : (
            <div className="disk-list">
              {disks.map((disk, index) => {
                const total = Number(disk.total_bytes || 0);
                const available = Number(disk.available_bytes || 0);
                const used = Math.max(0, total - available);
                const percent = total ? used / total * 100 : 0;
                return (
                  <div className="disk-row" key={`${disk.mount_point}-${index}`}>
                    <div className="disk-row-head">
                      <strong>{disk.mount_point || disk.name || '-'}</strong>
                      <span className="num tiny muted">
                        {bytes(used)} / {bytes(total)}（{percent.toFixed(1)}%）
                      </span>
                    </div>
                    <Meter value={percent} />
                    <div className="tiny muted">{disk.file_system || '-'}</div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h3 className="panel-title">基本信息</h3>
              <p className="panel-sub">操作系统、内核、CPU 与 Agent 版本。</p>
            </div>
          </div>
          <dl className="info-list">
            <InfoRow label="系统" value={inventory?.os} />
            <InfoRow label="架构" value={inventory?.arch} />
            <InfoRow label="内核" value={inventory?.kernel} />
            <InfoRow
              label="CPU 型号"
              value={inventory?.cpu_model ? `${inventory.cpu_model}${inventory.cpu_cores ? ` · ${inventory.cpu_cores} 核` : ''}` : null}
            />
            <InfoRow label="主机名" value={inventory?.hostname} />
          </dl>
        </section>
      </div>

      <section className="panel service-panel">
        <div className="panel-head">
          <div>
            <h3 className="panel-title">账单与月流量配额</h3>
            <p className="panel-sub">全部字段均为可选手动记录，用于续费提醒和流量阈值告警。</p>
          </div>
          <button className="secondary small" onClick={() => setEditing(true)}>
            <Icon name="settings" size={14} /> {info ? '编辑' : '添加记录'}
          </button>
        </div>

        {!info ? (
          <div className="tiny muted">尚未填写费用、到期日或流量配额。点击右上角“添加记录”开始。</div>
        ) : (
          <div className="service-grid">
            <div className="service-block">
              <div className="service-label">账单信息</div>
              <div className="billing-amount">
                {info.billingAmount != null
                  ? `${formatCurrency(info.billingAmount, info.billingCurrency)} / ${CYCLES.find(([v]) => v === info.billingCycle)?.[1] || '周期'}`
                  : '未记录金额'}
              </div>
              <div className="service-meta">
                <span className={`due-tag ${dueTone}`}>
                  {info.dueAt
                    ? days !== null && days < 0
                      ? `已过期 ${Math.abs(days)} 天`
                      : days === 0
                        ? '今天到期'
                        : `剩余 ${days} 天`
                    : '未设置到期日'}
                </span>
                {info.autoRenew && <span className="renew-tag">自动续费</span>}
              </div>
              <div className="tiny muted" style={{ marginTop: 8 }}>
                {info.provider ? `${info.provider} · ` : ''}
                {info.dueAt ? `到期/续费日 ${formatTime(info.dueAt)}` : '可只填写备注或流量信息'}
              </div>
              {info.billingNote && <div className="service-note">{info.billingNote}</div>}
            </div>

            <div className="service-block">
              <div className="service-label">
                月流量配额
                <span className="tiny muted">
                  {info.trafficMode === 'inbound' ? '仅入站' : info.trafficMode === 'outbound' ? '仅出站' : '双向'}
                  {' · '}每月 {info.trafficResetDay ?? 1} 日重置
                </span>
              </div>
              {info.trafficQuotaBytes ? (
                <>
                  <div className="billing-amount">
                    {bytes(info.trafficUsedBytes)} / {bytes(info.trafficQuotaBytes)}
                  </div>
                  <Meter value={trafficPercent} />
                  <div className="tiny muted" style={{ marginTop: 8 }}>
                    已用 {trafficPercent?.toFixed(1) ?? '-'}% · 阈值 {info.trafficAlertPercent ?? 85}%
                    {info.trafficUpdatedAt ? ` · 更新于 ${formatTime(info.trafficUpdatedAt)}` : ''}
                  </div>
                </>
              ) : (
                <div className="tiny muted">未设置流量配额。</div>
              )}
            </div>
          </div>
        )}
      </section>

      {editing && (
        <ServiceForm
          serverId={serverId}
          initial={info}
          onClose={() => setEditing(false)}
          onSaved={(service) => setData((prev) => ({ ...(prev || { inventory: null, disks: [] }), service }))}
        />
      )}
    </>
  );
}
