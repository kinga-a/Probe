import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type Channel, type Server } from '../api';
import { bps, percent, timeAgo } from '../format';
import { Empty, Icon, Meter, Modal, StatusPill, TokenPanel } from '../ui';
import { NotifyPicker } from '../NotifyPicker';
import { isOnline } from './Servers';

type FormState = {
  name: string;
  group_name: string;
  notifyEnabled: boolean;
  channelIds: string[];
};

const emptyForm: FormState = {
  name: '',
  group_name: 'default',
  notifyEnabled: true,
  channelIds: [],
};

export function AgentsPage({ onOpen }: { onOpen: (id: string) => void }) {
  const [items, setItems] = useState<Server[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('全部');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Server | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const [servers, channelList] = await Promise.all([api.servers(), api.channels()]);
    setItems(servers);
    setChannels(channelList);
    setLoading(false);
  }, []);

  useEffect(() => {
    load().catch(console.error);
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [load]);

  const groups = useMemo(() => {
    const set = new Set<string>();
    items.forEach((s) => set.add(s.group_name || 'default'));
    return ['全部', ...Array.from(set).sort()];
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((s) => {
      const matchGroup = group === '全部' || (s.group_name || 'default') === group;
      const matchQuery = !q || [s.name, s.hostname, s.group_name]
        .some((v) => String(v || '').toLowerCase().includes(q));
      return matchGroup && matchQuery;
    });
  }, [items, query, group]);

  function openCreate() {
    setEditing(null);
    setForm({ ...emptyForm, group_name: group === '全部' ? 'default' : group });
    setError('');
    setEditorOpen(true);
  }

  function openEdit(server: Server) {
    setEditing(server);
    setForm({
      name: server.name,
      group_name: server.group_name || 'default',
      notifyEnabled: server.notifyEnabled !== false,
      channelIds: server.channelIds || [],
    });
    setError('');
    setEditorOpen(true);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    setError('');
    try {
      if (editing) {
        await api.updateServer(editing.id, {
          name: form.name.trim(),
          group_name: form.group_name.trim() || 'default',
          notifyEnabled: form.notifyEnabled,
          channelIds: form.channelIds,
        });
      } else {
        const created = await api.createServer({
          name: form.name.trim(),
          group_name: form.group_name.trim() || 'default',
          notifyEnabled: form.notifyEnabled,
          channelIds: form.channelIds,
        });
        setToken(created.token);
      }
      setEditorOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function toggleNotify(server: Server) {
    await api.updateServer(server.id, { notifyEnabled: server.notifyEnabled === false });
    await load();
  }

  return (
    <>
      {token && <TokenPanel token={token} onClose={() => setToken('')} />}

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3 className="panel-title">Agent 管理</h3>
            <p className="panel-sub">主机 Agent 上报状态、资源指标、分组和通知范围。</p>
          </div>
          <div className="toolbar">
            <input
              style={{ width: 220 }}
              placeholder="搜索名称 / 主机 / 分组"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button onClick={openCreate}><Icon name="plus" size={15} /> 新增 Agent</button>
          </div>
        </div>

        <div className="filter-chips">
          {groups.map((name) => (
            <button
              key={name}
              className={`filter-chip ${group === name ? 'active' : ''}`}
              onClick={() => setGroup(name)}
            >
              {name}
              {name !== '全部' && <span>{items.filter((s) => (s.group_name || 'default') === name).length}</span>}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="grid" style={{ gap: 10, padding: 12 }}>
            {Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton" style={{ height: 58 }} />)}
          </div>
        ) : filtered.length === 0 ? (
          <Empty
            icon="server"
            title={query || group !== '全部' ? '没有匹配的 Agent' : '还没有 Agent'}
            description="创建第一台服务器，并在目标机器运行 Rust Agent。"
            action={!query && group === '全部' && <button onClick={openCreate}><Icon name="plus" size={15} /> 新增 Agent</button>}
          />
        ) : (
          <div className="table-wrap agent-table-wrap">
            <table className="data agent-table">
              <thead>
                <tr>
                  <th>主机</th>
                  <th>分组</th>
                  <th>状态</th>
                  <th>CPU</th>
                  <th>内存</th>
                  <th>磁盘</th>
                  <th>网络</th>
                  <th>通知</th>
                  <th>最近上报</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filtered.map((server) => {
                  const online = isOnline(server);
                  const muted = server.notifyEnabled === false;
                  return (
                    <tr key={server.id} className="clickable" onClick={() => onOpen(server.id)}>
                      <td data-label="主机">
                        <div className="primary-cell">
                          {server.name}
                          <span className="sub">{server.hostname || '未上报主机名'}</span>
                        </div>
                      </td>
                      <td data-label="分组"><span className="group-tag">{server.group_name || 'default'}</span></td>
                      <td data-label="状态"><StatusPill tone={online ? 'green' : 'red'}>{online ? '在线' : '离线'}</StatusPill></td>
                      <td data-label="CPU"><div className="metric-cell"><Meter value={server.cpu_percent} /><span className="num tiny">{percent(server.cpu_percent)}</span></div></td>
                      <td data-label="内存"><div className="metric-cell"><Meter value={server.memory_percent} /><span className="num tiny">{percent(server.memory_percent)}</span></div></td>
                      <td data-label="磁盘"><div className="metric-cell"><Meter value={server.disk_percent} /><span className="num tiny">{percent(server.disk_percent)}</span></div></td>
                      <td data-label="网络" className="tiny">
                        <div>↓ {bps(server.net_rx_bps)}</div>
                        <div>↑ {bps(server.net_tx_bps)}</div>
                      </td>
                      <td data-label="通知" onClick={(e) => e.stopPropagation()}>
                        <button
                          className={`notify-toggle ${muted ? 'off' : 'on'}`}
                          onClick={() => toggleNotify(server)}
                          title={muted ? '启用该服务器通知' : '暂停该服务器通知'}
                        >
                          <Icon name="bell" size={14} />
                          {muted ? '已静音' : '通知中'}
                        </button>
                      </td>
                      <td data-label="最近上报" className="tiny muted">{timeAgo(server.last_seen_at)}</td>
                      <td data-label="操作" onClick={(e) => e.stopPropagation()}>
                        <button className="icon-button" onClick={() => openEdit(server)} title="编辑分组和通知">
                          <Icon name="edit" size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        open={editorOpen}
        title={editing ? '编辑 Agent' : '新增 Agent'}
        onClose={() => setEditorOpen(false)}
      >
        <form className="form-grid" onSubmit={submit}>
          <div className="field">
            <label>名称</label>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="例如：重庆 VPS-01"
              required
              autoFocus
            />
          </div>
          <div className="field">
            <label>分组</label>
            <input
              list="server-group-options"
              value={form.group_name}
              onChange={(e) => setForm({ ...form, group_name: e.target.value })}
              placeholder="default"
            />
            <datalist id="server-group-options">
              {groups.filter((name) => name !== '全部').map((name) => <option key={name} value={name} />)}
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

          {error && <div className="error-banner" style={{ gridColumn: '1/-1' }}>{error}</div>}
          <div className="form-actions">
            <button type="button" className="secondary" onClick={() => setEditorOpen(false)}>取消</button>
            <button type="submit" disabled={saving}>
              {saving ? '保存中...' : editing ? '保存修改' : '生成 Agent Token'}
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}
