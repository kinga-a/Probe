import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type CreatedMcpToken, type McpScope, type McpToken } from '../api';
import { Icon } from '../ui';

function formatTime(value?: number | null) {
  if (!value) return '从未使用';
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}

function endpoint() {
  return `${window.location.origin}/mcp`;
}

function CopyButton({ text, label = '复制' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="secondary small"
      onClick={async () => {
        await navigator.clipboard?.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
    >
      {copied ? '已复制' : label}
    </button>
  );
}

export function McpPage() {
  const [tokens, setTokens] = useState<McpToken[]>([]);
  const [scopes, setScopes] = useState<McpScope[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreatedMcpToken | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [tokenResult, scopeResult] = await Promise.all([api.mcpTokens(), api.mcpScopes()]);
      setTokens(tokenResult);
      setScopes(scopeResult.scopes);
      setSelected((current) => current.length
        ? current
        : scopeResult.scopes.filter((item) => item.scope.endsWith(':read')).map((item) => item.scope));
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载 MCP 配置失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const groups = useMemo(() => {
    const map = new Map<string, McpScope[]>();
    for (const scope of scopes) {
      const list = map.get(scope.group) || [];
      list.push(scope);
      map.set(scope.group, list);
    }
    return [...map.entries()];
  }, [scopes]);

  function toggleScope(scope: string) {
    setSelected((current) => current.includes(scope)
      ? current.filter((item) => item !== scope)
      : [...current, scope]);
  }

  function toggleGroup(items: McpScope[]) {
    const names = items.map((item) => item.scope);
    const allSelected = names.every((name) => selected.includes(name));
    setSelected((current) => allSelected
      ? current.filter((scope) => !names.includes(scope))
      : [...new Set([...current, ...names])]);
  }

  async function createToken() {
    if (!name.trim() || !selected.length) return;
    setBusy(true);
    setError('');
    try {
      const token = await api.createMcpToken({ name: name.trim(), scopes: selected });
      setCreated(token);
      setShowCreate(false);
      setName('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建 Token 失败');
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(token: McpToken) {
    await api.updateMcpToken(token.id, { enabled: token.enabled !== 1 });
    await load();
  }

  async function removeToken(token: McpToken) {
    if (!window.confirm(`确定吊销并删除「${token.name}」的 MCP Token？`)) return;
    await api.deleteMcpToken(token.id);
    await load();
  }

  const clientConfig = created
    ? JSON.stringify({
      mcpServers: {
        edgeprobe: {
          url: endpoint(),
          headers: { Authorization: `Bearer ${created.token}` },
        },
      },
    }, null, 2)
    : JSON.stringify({
      mcpServers: {
        edgeprobe: {
          url: endpoint(),
          headers: { Authorization: 'Bearer epmcp_你的_TOKEN' },
        },
      },
    }, null, 2);

  return (
    <div className="mcp-page">
      <section className="panel">
        <div className="panel-head">
          <div>
            <h3 className="panel-title">MCP 接入</h3>
            <p className="panel-sub">通过标准 MCP JSON-RPC 工具查询和管理监控、通知、服务器、告警与设置。Token 仅在创建时完整显示。</p>
          </div>
          <button type="button" onClick={() => setShowCreate(true)}>
            <Icon name="plus" size={16} /> 新增 Token
          </button>
        </div>

        {error && <div className="error-banner">{error}</div>}

        <div className="mcp-endpoint">
          <div>
            <span className="label">MCP Endpoint</span>
            <code>{endpoint()}</code>
          </div>
          <CopyButton text={endpoint()} />
        </div>

        <div className="mcp-config-head">
          <strong>客户端配置示例</strong>
          <CopyButton text={clientConfig} label="复制配置" />
        </div>
        <pre className="code-block mcp-config">{clientConfig}</pre>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3 className="panel-title">Token 列表</h3>
            <p className="panel-sub">每个 Token 可单独勾选读取或写入权限；停用或吊销后立即失效。</p>
          </div>
        </div>

        {loading ? (
          <div className="empty">正在加载...</div>
        ) : tokens.length === 0 ? (
          <div className="empty">
            <div className="empty-icon"><Icon name="key" size={24} /></div>
            <div className="empty-title">还没有 MCP Token</div>
            <div className="empty-desc">新增 Token 并选择允许 MCP 客户端调用的工具权限。</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>权限</th>
                  <th>最近使用</th>
                  <th>状态</th>
                  <th style={{ textAlign: 'right' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {tokens.map((token) => (
                  <tr key={token.id}>
                    <td>
                      <div className="primary-cell">
                        {token.name}
                        <span className="sub mono">{token.token_prefix}••••••</span>
                      </div>
                    </td>
                    <td>
                      <div className="mcp-scope-chips">
                        {token.scopes.slice(0, 4).map((scope) => <span key={scope}>{scope}</span>)}
                        {token.scopes.length > 4 && <span>+{token.scopes.length - 4}</span>}
                      </div>
                    </td>
                    <td className="tiny muted">{formatTime(token.last_used_at)}</td>
                    <td>
                      <span className={`badge ${token.enabled === 1 && !token.revoked_at ? 'green' : 'gray'}`}>
                        {token.enabled === 1 && !token.revoked_at ? '启用中' : '已停用'}
                      </span>
                    </td>
                    <td>
                      <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="text-action" onClick={() => toggleEnabled(token)}>
                          {token.enabled === 1 ? '停用' : '启用'}
                        </button>
                        <button type="button" className="text-action danger" onClick={() => removeToken(token)}>
                          吊销
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showCreate && (
        <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && setShowCreate(false)}>
          <div className="modal mcp-modal">
            <div className="modal-head">
              <h3 className="modal-title">新增 MCP Token</h3>
              <button type="button" className="modal-close" onClick={() => setShowCreate(false)}>
                <Icon name="close" size={16} />
              </button>
            </div>

            <div className="field">
              <label>Token 名称</label>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：Cursor 生产环境" />
            </div>

            <div className="scope-groups">
              {groups.map(([group, items]) => {
                const names = items.map((item) => item.scope);
                const allSelected = names.every((scope) => selected.includes(scope));
                return (
                  <div className="scope-group" key={group}>
                    <label className="scope-group-head">
                      <span>{group}</span>
                      <button type="button" className="text-action" onClick={() => toggleGroup(items)}>
                        {allSelected ? '取消全选' : '全选'}
                      </button>
                    </label>
                    <div className="scope-options">
                      {items.map((item) => (
                        <label className={`scope-option ${selected.includes(item.scope) ? 'checked' : ''}`} key={item.scope}>
                          <input
                            type="checkbox"
                            checked={selected.includes(item.scope)}
                            onChange={() => toggleScope(item.scope)}
                          />
                          <span>
                            <strong>{item.label}</strong>
                            <code>{item.scope}</code>
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="form-actions">
              <button type="button" className="secondary" onClick={() => setShowCreate(false)}>取消</button>
              <button type="button" onClick={createToken} disabled={busy || !name.trim() || !selected.length}>
                {busy ? '创建中...' : '创建 Token'}
              </button>
            </div>
          </div>
        </div>
      )}

      {created && (
        <div className="modal-overlay">
          <div className="modal">
            <div className="modal-head">
              <h3 className="modal-title">Token 只显示一次</h3>
            </div>
            <div className="token-panel">
              <div className="mcp-created-token">
                <code>{created.token}</code>
                <CopyButton text={created.token} label="复制 Token" />
              </div>
              <p className="help">请立即保存。关闭后无法再次查看完整 Token，只能重新创建或重置。</p>
            </div>
            <div className="mcp-config-head" style={{ marginTop: 14 }}>
              <strong>客户端配置</strong>
              <CopyButton text={clientConfig} label="复制 JSON" />
            </div>
            <pre className="code-block mcp-config">{clientConfig}</pre>
            <div className="form-actions">
              <button type="button" onClick={() => setCreated(null)}>我已保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
