import { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { Icon } from './ui';
import { Overview, ServerDetail } from './pages/Servers';
import { AgentsPage } from './pages/Agents';
import { Monitors } from './pages/Monitors';
import { Alerts } from './pages/Alerts';
import { NotificationsPage } from './pages/Notifications';
import { McpPage } from './pages/Mcp';
import { SettingsPage } from './pages/Settings';
import { PublicStatus } from './pages/PublicStatus';

type Route = { name: string; id?: string };
type Theme = 'light' | 'dark';
const THEME_STORAGE_KEY = 'edgeprobe-theme';

function getInitialTheme(): Theme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function parseHash(): Route {
  const hash = window.location.hash.replace(/^#\/?/, '');
  const parts = hash.split('/').filter(Boolean);
  if ((parts[0] === 'servers' || parts[0] === 'agents') && parts[1]) {
    return { name: 'server', id: parts[1] };
  }
  if (['agents', 'monitors', 'alerts', 'notifications', 'mcp', 'settings'].includes(parts[0])) {
    return { name: parts[0] };
  }
  return { name: 'overview' };
}

function go(path: string) {
  window.location.hash = path;
}

function Login({ onLogin }: { onLogin: () => void }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<'totp' | 'recovery' | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await api.login(username, password, challenge === 'recovery'
        ? { recoveryCode: code }
        : { totpCode: code });
      onLogin();
    } catch (err) {
      const message = err instanceof Error ? err.message : '登录失败';
      setError(message);
      if (message.includes('动态验证码')) setChallenge('totp');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="login-hero"><Icon name="monitor" size={23} /></div>
        <h1>欢迎回来</h1>
        <p className="sub">登录 EdgeProbe，查看主机指标、HTTP 可用性和告警事件。</p>
        {error && <div className="error-banner">{error}</div>}
        <div className="field">
          <label>用户名</label>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </div>
        <div className="field" style={{ marginTop: 14 }}>
          <label>密码</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </div>
        {challenge && (
          <div className="field" style={{ marginTop: 14 }}>
            <label>{challenge === 'recovery' ? '一次性恢复码' : '两步验证动态码'}</label>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={challenge === 'recovery' ? 'eprc-xxxx-...' : '6 位数字'}
              autoComplete="one-time-code"
              autoFocus
            />
            <button
              type="button"
              className="text-action"
              style={{ justifySelf: 'start', padding: '4px 0' }}
              onClick={() => {
                setChallenge(challenge === 'totp' ? 'recovery' : 'totp');
                setCode('');
                setError('');
              }}
            >
              {challenge === 'totp' ? '使用恢复码登录' : '返回动态码'}
            </button>
          </div>
        )}
        <button className="block" style={{ marginTop: 22 }} disabled={loading}>
          {loading ? '登录中...' : challenge ? '验证并登录' : '进入控制台'}
        </button>
        <div className="login-foot">默认账号仅用于本地开发，生产环境请通过环境变量修改。</div>
      </form>
    </div>
  );
}

export default function App() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [route, setRoute] = useState<Route>(parseHash());
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [isPublicStatus] = useState(() => {
    const path = window.location.pathname.replace(/\/+$/, '');
    return path === '/status' || window.location.hash.replace(/^#\/?/, '').startsWith('status');
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemThemeChange = (event: MediaQueryListEvent) => {
      let saved: string | null = null;
      try {
        saved = localStorage.getItem(THEME_STORAGE_KEY);
      } catch {
        saved = null;
      }
      if (saved !== 'light' && saved !== 'dark') {
        setTheme(event.matches ? 'dark' : 'light');
      }
    };
    media.addEventListener('change', onSystemThemeChange);
    return () => media.removeEventListener('change', onSystemThemeChange);
  }, []);

  useEffect(() => {
    if (isPublicStatus) return;
    api.me().then(() => setAuthed(true)).catch(() => setAuthed(false));
    const onHash = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [isPublicStatus]);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // 存储不可用时仅在当前会话切换。
    }
  };
  const themeLabel = theme === 'dark' ? '浅色模式' : '深色模式';

  if (isPublicStatus) {
    return (
      <>
        <button
          type="button"
          className="theme-floating icon-button"
          onClick={toggleTheme}
          aria-label={themeLabel}
          title={themeLabel}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
        </button>
        <PublicStatus />
      </>
    );
  }

  const navGroups = useMemo(() => [
    {
      label: '监控',
      items: [
        { name: 'overview', label: '总览', hash: '#/', icon: 'overview' },
        { name: 'agents', label: 'Agent 管理', hash: '#/agents', icon: 'server' },
        { name: 'monitors', label: 'HTTP 拨测', hash: '#/monitors', icon: 'monitor' },
        { name: 'alerts', label: '告警中心', hash: '#/alerts', icon: 'alert' },
      ],
    },
    {
      label: '配置',
      items: [
        { name: 'notifications', label: '通知渠道', hash: '#/notifications', icon: 'bell' },
        { name: 'mcp', label: 'MCP 接入', hash: '#/mcp', icon: 'key' },
        { name: 'settings', label: '设置', hash: '#/settings', icon: 'settings' },
      ],
    },
  ], []);
  const nav = navGroups.flatMap((group) => group.items);

  if (authed === null) {
    return <div className="empty" style={{ minHeight: '100vh' }}>正在加载 EdgeProbe...</div>;
  }
  if (!authed) {
    return (
      <>
        <button
          type="button"
          className="theme-floating icon-button"
          onClick={toggleTheme}
          aria-label={themeLabel}
          title={themeLabel}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
        </button>
        <Login onLogin={() => setAuthed(true)} />
      </>
    );
  }

  const title = route.name === 'server'
    ? '服务器详情'
    : nav.find((n) => n.name === route.name)?.label || '总览';
  const subtitle = route.name === 'overview'
    ? '主机、网站可用性与最新告警一屏掌握'
    : route.name === 'agents'
      ? 'Agent 在线状态、主机资源、分组与通知范围'
      : route.name === 'monitors'
        ? 'HTTP/HTTPS 拨测、响应耗时与连续失败事件'
        : route.name === 'alerts'
          ? '离线、资源阈值和拨测异常事件'
          : route.name === 'notifications'
            ? 'Webhook、Bark 渠道与投递记录'
            : route.name === 'mcp'
              ? 'MCP Token、细粒度权限和客户端接入配置'
              : '阈值、保留策略、两步验证与外部访问地址';

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="logo"><span className="logo-mark" /> EdgeProbe</div>
        <nav className="nav">
          {navGroups.map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              {group.items.map((item) => (
                <button
                  key={item.name}
                  className={`nav-item ${route.name === item.name ? 'active' : ''}`}
                  onClick={() => go(item.hash.slice(1))}
                >
                  <Icon name={item.icon} size={18} className="nav-icon" />
                  <span className="nav-text">{item.label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-version">EdgeProbe v0.9.0</div>
          <button
            type="button"
            className="nav-item sidebar-action theme-switch"
            onClick={toggleTheme}
            aria-label={themeLabel}
            title={themeLabel}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} className="nav-icon" />
            <span className="nav-text">{themeLabel}</span>
          </button>
          <button
            type="button"
            className="nav-item sidebar-action"
            onClick={async () => {
              await api.logout();
              setAuthed(false);
            }}
            aria-label="退出登录"
            title="退出登录"
          >
            <Icon name="logout" size={18} className="nav-icon" />
            <span className="nav-text">退出登录</span>
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <h1>{title}</h1>
            <p>{subtitle}</p>
          </div>
        </header>

        <div className="page route-transition" key={`${route.name}-${route.id || ''}`}>
          {route.name === 'overview' && <Overview />}
          {route.name === 'agents' && <AgentsPage onOpen={(id) => go(`/servers/${id}`)} />}
          {route.name === 'server' && route.id && (
            <ServerDetail id={route.id} onBack={() => go('/agents')} />
          )}
          {route.name === 'monitors' && <Monitors />}
          {route.name === 'alerts' && <Alerts />}
          {route.name === 'notifications' && <NotificationsPage />}
          {route.name === 'mcp' && <McpPage />}
          {route.name === 'settings' && <SettingsPage />}
        </div>
      </main>
    </div>
  );
}
