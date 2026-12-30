import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '../api';

const thresholdFields: [string, string, string][] = [
  ['offlineThresholdSeconds', '离线判定秒数', '超过该时间未收到 Agent 上报则判定离线。'],
  ['cpuThreshold', 'CPU 阈值（%）', '连续采样达到阈值后产生资源告警。'],
  ['memoryThreshold', '内存阈值（%）', ''],
  ['diskThreshold', '磁盘阈值（%）', ''],
  ['httpFailureThreshold', 'HTTP 连续失败次数', '达到次数后产生拨测告警。'],
  ['rawRetentionDays', '主机指标保留天数', '过期原始指标会由定时任务清理。'],
  ['checkRetentionDays', '拨测记录保留天数', '过期检测明细会被清理。'],
];

function formatTime(value?: number | null) {
  if (!value) return '-';
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}

function RecoveryCodes({ codes, onClose }: { codes: string[]; onClose: () => void }) {
  return (
    <div className="token-panel totp-codes">
      <strong>请立即保存一次性恢复码</strong>
      <p className="help">恢复码只会显示这一次；每个恢复码只能使用一次。</p>
      <div className="recovery-grid">
        {codes.map((code) => <code key={code}>{code}</code>)}
      </div>
      <div className="form-actions" style={{ marginTop: 12 }}>
        <button type="button" className="secondary" onClick={() => navigator.clipboard?.writeText(codes.join('\n'))}>
          复制全部
        </button>
        <button type="button" onClick={onClose}>我已保存</button>
      </div>
    </div>
  );
}

function TotpCard() {
  const [enabled, setEnabled] = useState(false);
  const [enabledAt, setEnabledAt] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [qrCode, setQrCode] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newCodes, setNewCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    const status = await api.totpStatus();
    setEnabled(status.enabled);
    setEnabledAt(status.enabledAt);
    setRemaining(status.recoveryCodesRemaining);
  }, []);

  useEffect(() => {
    load().catch(console.error);
  }, [load]);

  useEffect(() => {
    if (!setup) {
      setQrCode('');
      return;
    }
    QRCode.toDataURL(setup.otpauthUrl, { width: 184, margin: 1, color: { dark: '#0f172a', light: '#ffffff' } })
      .then(setQrCode)
      .catch(() => setQrCode(''));
  }, [setup]);

  async function startSetup() {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      setSetup(await api.totpSetup());
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成密钥失败');
    } finally {
      setBusy(false);
    }
  }

  async function enable() {
    if (!setup) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.totpEnable(setup.secret, code);
      setNewCodes(result.recoveryCodes);
      setSetup(null);
      setCode('');
      await load();
      setMessage('两步验证已开启');
    } catch (err) {
      setError(err instanceof Error ? err.message : '开启失败');
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setError('');
    try {
      await api.totpDisable({ password, totpCode: code, recoveryCode });
      setEnabled(false);
      setEnabledAt(null);
      setRemaining(0);
      setPassword('');
      setCode('');
      setRecoveryCode('');
      setMessage('两步验证已关闭');
    } catch (err) {
      setError(err instanceof Error ? err.message : '关闭失败');
    } finally {
      setBusy(false);
    }
  }

  async function regenerate() {
    setBusy(true);
    setError('');
    try {
      const result = await api.totpRegenerate(password, code);
      setNewCodes(result.recoveryCodes);
      setPassword('');
      setCode('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '重新生成失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel settings-panel">
      <div className="panel-head">
        <div>
          <h3 className="panel-title">两步验证（TOTP）</h3>
          <p className="panel-sub">使用验证器 App 生成 6 位动态码；开启后登录需要密码和动态码或恢复码。</p>
        </div>
        <span className={`badge ${enabled ? 'green' : 'gray'}`}>{enabled ? '已开启' : '未开启'}</span>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {message && <div className="success-text tiny" style={{ marginBottom: 12 }}>{message}</div>}
      {newCodes && <RecoveryCodes codes={newCodes} onClose={() => setNewCodes(null)} />}

      {!enabled && !setup && (
        <div className="totp-actions">
          <p className="tiny muted">建议使用 1Password、Authy、Google Authenticator 等支持 TOTP 的应用。</p>
          <button type="button" onClick={startSetup} disabled={busy}>{busy ? '生成中...' : '开启两步验证'}</button>
        </div>
      )}

      {!enabled && setup && (
        <div className="totp-setup">
          <div className="totp-qr-row">
            {qrCode && <img className="totp-qr" src={qrCode} alt="TOTP 二维码" width={184} height={184} />}
            <div className="field">
              <label>手动输入密钥</label>
              <div className="token-box">{setup.secret}</div>
              <span className="help">可扫描左侧二维码，或手动将密钥输入验证器。</span>
            </div>
          </div>
          <details className="totp-uri-details">
            <summary className="tiny muted">查看 otpauth 导入地址</summary>
            <code className="code-block totp-uri">{setup.otpauthUrl}</code>
          </details>
          <div className="field" style={{ marginTop: 12 }}>
            <label>输入验证器中的 6 位动态码</label>
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="000000" maxLength={6} />
          </div>
          <div className="form-actions" style={{ marginTop: 14 }}>
            <button type="button" className="secondary" onClick={() => setSetup(null)}>取消</button>
            <button type="button" onClick={enable} disabled={busy || code.length < 6}>确认开启</button>
          </div>
        </div>
      )}

      {enabled && (
        <div className="totp-manage">
          <div className="totp-meta">
            <span>开启时间：{formatTime(enabledAt)}</span>
            <span>未使用恢复码：{remaining} 个</span>
          </div>

          <div className="form-grid" style={{ marginTop: 14 }}>
            <div className="field">
              <label>登录密码</label>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
            </div>
            <div className="field">
              <label>当前动态码</label>
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="6 位动态码" maxLength={6} />
            </div>
            <div className="field">
              <label>恢复码（关闭时可替代动态码）</label>
              <input value={recoveryCode} onChange={(e) => setRecoveryCode(e.target.value)} placeholder="eprc-..." />
            </div>
          </div>

          <div className="form-actions" style={{ marginTop: 14 }}>
            <button type="button" className="secondary" onClick={regenerate} disabled={busy || !password || code.length < 6}>
              重新生成恢复码
            </button>
            <button type="button" className="danger" onClick={disable} disabled={busy || !password || (!code && !recoveryCode)}>
              关闭两步验证
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function SettingsPage() {
  const [settings, setSettings] = useState<Record<string, number | string>>({});
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setSettings(await api.settings());
  }, []);

  useEffect(() => {
    load().catch(console.error);
  }, [load]);

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api.saveSettings(settings);
      setSaved('设置已保存');
      setTimeout(() => setSaved(''), 2200);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    }
  }

  return (
    <div className="settings-stack">
      <form className="panel settings-panel" onSubmit={saveSettings}>
        <div className="panel-head">
          <div>
            <h3 className="panel-title">全局设置</h3>
            <p className="panel-sub">阈值、保留策略和通知中的外部访问地址。通知渠道已移至独立的「通知渠道」页面。</p>
          </div>
          <button type="submit">保存设置</button>
        </div>

        {error && <div className="error-banner">{error}</div>}
        {saved && <div className="success-text tiny" style={{ marginBottom: 12 }}>{saved}</div>}

        <div className="field" style={{ marginBottom: 14 }}>
          <label>外部访问地址</label>
          <input
            value={String(settings.publicBaseUrl || '')}
            onChange={(e) => setSettings({ ...settings, publicBaseUrl: e.target.value })}
            placeholder="https://probe.example.com"
          />
          <span className="help">用于 Bark/Webhook payload 中的详情跳转链接；留空则不生成链接。</span>
        </div>

        <div className="form-grid">
          {thresholdFields.map(([key, label, help]) => (
            <div className="field" key={key}>
              <label>{label}</label>
              <input
                type="number"
                value={settings[key] ?? ''}
                onChange={(e) => setSettings({ ...settings, [key]: Number(e.target.value) })}
              />
              {help ? <span className="help">{help}</span> : null}
            </div>
          ))}
        </div>
      </form>

      <TotpCard />
    </div>
  );
}
