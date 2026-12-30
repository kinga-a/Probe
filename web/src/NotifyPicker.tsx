import type { Channel } from './api';

export function NotifyPicker({
  channels,
  enabled,
  selectedIds,
  onEnabledChange,
  onSelectedIdsChange,
}: {
  channels: Channel[];
  enabled: boolean;
  selectedIds: string[];
  onEnabledChange: (enabled: boolean) => void;
  onSelectedIdsChange: (ids: string[]) => void;
}) {
  const activeChannels = channels.filter((c) => c.enabled);

  function toggle(id: string) {
    onSelectedIdsChange(
      selectedIds.includes(id)
        ? selectedIds.filter((item) => item !== id)
        : [...selectedIds, id]
    );
  }

  return (
    <div className="notify-picker">
      <label className="notify-switch-row">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => onEnabledChange(e.target.checked)}
        />
        <span>启用该资源的告警通知</span>
      </label>

      {enabled && (
        <>
          <div className="notify-picker-help">
            不指定渠道时，使用通知中心中匹配事件、级别和资源范围的全部启用渠道。
          </div>
          {activeChannels.length === 0 ? (
            <div className="notify-empty">暂无启用渠道，请先在「通知渠道」中添加。</div>
          ) : (
            <div className="notify-channel-options">
              {activeChannels.map((channel) => (
                <label key={channel.id} className="notify-channel-option">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(channel.id)}
                    onChange={() => toggle(channel.id)}
                  />
                  <span className={`channel-dot ${channel.type}`}>{channel.type === 'webhook' ? 'W' : 'B'}</span>
                  <span>{channel.name}</span>
                </label>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
