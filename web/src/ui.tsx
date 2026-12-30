import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { CheckResult } from './api';

const paths: Record<string, ReactNode> = {
  overview: <><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></>,
  monitor: <><circle cx="12" cy="12" r="9" /><path d="M3 12h4l2-5 3 10 2-5h7" /></>,
  alert: <><path d="M12 3 2.8 19h18.4L12 3Z" /><path d="M12 9v5" /><path d="M12 17.5h.01" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.51 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.24.58.8.97 1.44 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" /></>,
  server: <><rect x="3" y="4" width="18" height="7" rx="2" /><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M7 7.5h.01M7 16.5h.01" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  refresh: <><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></>,
  pause: <><rect x="7" y="5" width="3.5" height="14" rx="1" /><rect x="13.5" y="5" width="3.5" height="14" rx="1" /></>,
  play: <path d="M8 5.5v13l11-6.5-11-6.5Z" />,
  edit: <><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z" /></>,
  trash: <><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14H6L5 6" /><path d="M10 11v5M14 11v5" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  close: <path d="M18 6 6 18M6 6l12 12" />,
  copy: <><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
  logout: <><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5M21 12H9" /></>,
  arrow: <path d="M19 12H5M12 19l-7-7 7-7" />,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18Z" /></>,
  bell: <><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></>,
  moon: <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />,
  key: <><circle cx="7.5" cy="15.5" r="4.5" /><path d="m10.7 12.3 8.3-8.3" /><path d="m16 5 3 3" /><path d="m19 8 2-2" /></>,
};

export function Icon({ name, size = 18, className = '' }: { name: string; size?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] || paths.overview}
    </svg>
  );
}

export function StatusPill({
  tone = 'gray',
  children,
  pulse = false,
}: {
  tone?: 'green' | 'red' | 'amber' | 'blue' | 'gray';
  children: ReactNode;
  pulse?: boolean;
}) {
  return (
    <span className={`badge ${tone}`}>
      <i className={`dot ${pulse ? 'pulse' : ''}`} />
      {children}
    </span>
  );
}

export function Meter({ value, tone }: { value?: number | null; tone?: 'green' | 'amber' | 'red' }) {
  const n = Number(value ?? 0);
  const auto = tone || (n >= 90 ? 'red' : n >= 75 ? 'amber' : 'green');
  return (
    <div className={`progress ${auto}`} aria-label={`${n.toFixed(1)}%`}>
      <span style={{ width: `${Math.min(100, Math.max(0, n))}%` }} />
    </div>
  );
}

export function Heartbeat({
  items,
  compact = false,
  limit = 60,
}: {
  items: Pick<CheckResult, 'success' | 'checked_at' | 'latency_ms' | 'status_code' | 'error'>[];
  compact?: boolean;
  limit?: number;
}) {
  const shown = items.slice(-limit);
  if (!shown.length) {
    return <div className="tiny muted">暂无检测记录</div>;
  }
  return (
    <div className={`hb ${compact ? 'compact' : ''}`}>
      {shown.map((r, i) => (
        <div
          key={`${r.checked_at}-${i}`}
          className={`hb-bar ${r.success ? 'ok' : 'fail'}`}
          title={`${new Date(r.checked_at).toLocaleString('zh-CN')}\n${
            r.success ? '成功' : '失败'
          }${r.status_code ? ` · HTTP ${r.status_code}` : ''}${
            r.latency_ms != null ? ` · ${r.latency_ms}ms` : ''
          }${r.error ? `\n${r.error}` : ''}`}
        />
      ))}
    </div>
  );
}

export function Kpi({
  label,
  value,
  hint,
  icon,
  tone = 'blue',
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon: string;
  tone?: 'blue' | 'green' | 'red' | 'amber' | 'violet';
}) {
  return (
    <div className={`kpi ${tone}`}>
      <div className="kpi-top">
        <span className="kpi-label">{label}</span>
        <span className="kpi-icon"><Icon name={icon} size={17} /></span>
      </div>
      <div className="kpi-value">{value}</div>
      {hint ? <div className="kpi-hint">{hint}</div> : null}
    </div>
  );
}

export function Empty({
  icon = 'overview',
  title,
  description,
  action,
}: {
  icon?: string;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon"><Icon name={icon} size={24} /></div>
      <div className="empty-title">{title}</div>
      {description ? <div className="empty-desc">{description}</div> : null}
      {action}
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true">
        <div className="modal-head">
          <h3 className="modal-title">{title}</h3>
          <button className="modal-close" onClick={onClose} aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body
  );
}

export function TokenPanel({ token, onClose }: { token: string; onClose: () => void }) {
  const command = `EDGEPROBE_ENDPOINT="${window.location.origin}" EDGEPROBE_TOKEN="${token}" ./edgeprobe-agent`;
  return (
    <div className="panel token-panel">
      <div className="panel-head">
        <div>
          <h3 className="panel-title">Agent Token 仅显示一次</h3>
          <p className="panel-sub">请复制并安全保存；关闭后无法再次查看完整 Token，只能重置。</p>
        </div>
      </div>
      <div className="token-box">{token}</div>
      <div className="code-block">{command}</div>
      <div className="toolbar" style={{ marginTop: 14 }}>
        <button className="secondary" onClick={() => navigator.clipboard?.writeText(command)}>
          <Icon name="copy" size={15} /> 复制启动命令
        </button>
        <button onClick={onClose}>我已保存</button>
      </div>
    </div>
  );
}
