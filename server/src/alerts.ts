import { db } from './db.js';
import { newId } from './crypto.js';
import { dispatchAlert } from './notify.js';
import type { MetricInput } from './types.js';

type RaiseInput = {
  dedupeKey: string;
  serverId?: string | null;
  monitorId?: string | null;
  type: string;
  severity?: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  context?: Record<string, unknown>;
};

export async function raiseAlert(input: RaiseInput) {
  const existing = await db.prepare(`
    SELECT * FROM alert_events
    WHERE dedupe_key = ? AND status = 'firing'
    ORDER BY started_at DESC
    LIMIT 1
  `).get(input.dedupeKey) as { id: string } | undefined;

  if (existing) return existing.id;

  const id = newId();
  const now = Date.now();
  await db.prepare(`
    INSERT INTO alert_events(
      id, dedupe_key, server_id, monitor_id, type, severity, status,
      title, message, context_json, started_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'firing', ?, ?, ?, ?, ?)
  `).run(
    id,
    input.dedupeKey,
    input.serverId || null,
    input.monitorId || null,
    input.type,
    input.severity || 'warning',
    input.title,
    input.message,
    JSON.stringify(input.context || {}),
    now,
    now
  );

  const alert = await db.prepare('SELECT * FROM alert_events WHERE id = ?').get(id);
  await dispatchAlert(alert as any, 'firing');
  return id;
}

export async function resolveAlert(dedupeKey: string, message?: string) {
  const alert = await db.prepare(`
    SELECT * FROM alert_events
    WHERE dedupe_key = ? AND status = 'firing'
    ORDER BY started_at DESC
    LIMIT 1
  `).get(dedupeKey) as any;

  if (!alert) return;

  const now = Date.now();
  const resolvedMessage = message || `${alert.title} 已恢复`;
  await db.prepare(`
    UPDATE alert_events
    SET status = 'resolved', resolved_at = ?, message = ?
    WHERE id = ?
  `).run(now, resolvedMessage, alert.id);

  const updated = await db.prepare('SELECT * FROM alert_events WHERE id = ?').get(alert.id);
  await dispatchAlert(updated as any, 'resolved');
}

export async function evaluateMetricAlerts(
  server: { id: string; name: string },
  metrics: MetricInput,
  settings: Record<string, any>
) {
  const checks: Array<{
    key: string;
    type: string;
    label: string;
    value?: number;
    threshold: number;
    unit: string;
  }> = [
    {
      key: 'cpu',
      type: 'cpu_high',
      label: 'CPU 使用率过高',
      value: metrics.cpu_percent,
      threshold: Number(settings.cpuThreshold ?? 90),
      unit: '%',
    },
    {
      key: 'memory',
      type: 'memory_high',
      label: '内存使用率过高',
      value: metrics.memory_percent,
      threshold: Number(settings.memoryThreshold ?? 90),
      unit: '%',
    },
    {
      key: 'disk',
      type: 'disk_high',
      label: '磁盘使用率过高',
      value: metrics.disk_percent,
      threshold: Number(settings.diskThreshold ?? 90),
      unit: '%',
    },
  ];

  for (const check of checks) {
    if (typeof check.value !== 'number' || Number.isNaN(check.value)) continue;
    const dedupeKey = `server:${server.id}:${check.key}`;
    if (check.value >= check.threshold) {
      await raiseAlert({
        dedupeKey,
        serverId: server.id,
        type: check.type,
        severity: check.value >= check.threshold + 5 ? 'critical' : 'warning',
        title: `${server.name} ${check.label}`,
        message: `${check.label}：${check.value.toFixed(1)}${check.unit}，阈值 ${check.threshold}${check.unit}`,
        context: { value: check.value, threshold: check.threshold },
      });
    } else if (check.value <= Math.max(0, check.threshold - 5)) {
      await resolveAlert(
        dedupeKey,
        `${server.name} ${check.label}已恢复：${check.value.toFixed(1)}${check.unit}`
      );
    }
  }
}
