import { db, getSettings } from './db.js';
import { raiseAlert, resolveAlert } from './alerts.js';

let running = false;

function isExpectedStatus(status: number, rule: string): boolean {
  const trimmed = rule.trim();
  if (!trimmed || trimmed === '200-399') return status >= 200 && status < 400;
  return trimmed.split(',').some((part) => {
    const range = part.trim();
    if (range.includes('-')) {
      const [start, end] = range.split('-').map(Number);
      return status >= start && status <= end;
    }
    return Number(range) === status;
  });
}

export async function checkHttpMonitor(monitor: any, failureThreshold: number) {
  const started = Date.now();
  let success = false;
  let statusCode: number | null = null;
  let error: string | null = null;
  let latencyMs: number | null = null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), monitor.timeout_ms);
    const response = await fetch(monitor.url, {
      method: monitor.method || 'GET',
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'EdgeProbe-Monitor/0.1' },
    });
    clearTimeout(timer);
    latencyMs = Date.now() - started;
    statusCode = response.status;

    const expected = isExpectedStatus(response.status, monitor.expected_status || '200-399');
    let keywordMatched = true;
    if (monitor.keyword) {
      const text = await response.text();
      keywordMatched = text.includes(monitor.keyword);
    }

    if (!expected) {
      error = `非预期状态码 ${response.status}`;
    } else if (!keywordMatched) {
      error = `响应中未找到关键字`;
    } else {
      success = true;
    }
  } catch (e) {
    latencyMs = Date.now() - started;
    error = e instanceof Error ? e.message : String(e);
  }

  const now = Date.now();
  const previousFailures = Number(monitor.consecutive_failures || 0);
  const consecutiveFailures = success ? 0 : previousFailures + 1;

  await db.prepare(`
    INSERT INTO check_results(monitor_id, checked_at, success, status_code, latency_ms, error, source)
    VALUES (?, ?, ?, ?, ?, ?, 'local')
  `).run(monitor.id, now, success ? 1 : 0, statusCode, latencyMs, error);

  await db.prepare(`
    UPDATE monitors
    SET last_checked_at = ?, last_success = ?, last_latency_ms = ?, last_status_code = ?,
        last_error = ?, consecutive_failures = ?, updated_at = ?
    WHERE id = ?
  `).run(
    now,
    success ? 1 : 0,
    latencyMs,
    statusCode,
    error,
    consecutiveFailures,
    now,
    monitor.id
  );

  const dedupeKey = `monitor:${monitor.id}:http`;
  if (!success && consecutiveFailures >= failureThreshold) {
    await raiseAlert({
      dedupeKey,
      monitorId: monitor.id,
      type: 'http_down',
      severity: 'critical',
      title: `${monitor.name} 拨测失败`,
      message: error || `HTTP 检测失败，状态码 ${statusCode ?? '未知'}，耗时 ${latencyMs ?? '-'}ms`,
      context: { url: monitor.url, statusCode, latencyMs, consecutiveFailures },
    });
  }

  if (success) {
    await resolveAlert(dedupeKey, `${monitor.name} 已恢复，耗时 ${latencyMs ?? '-'}ms`);
  }

  return { monitorId: monitor.id, success, latencyMs, error };
}

export async function runCronTick() {
  if (running) return { skipped: true };
  running = true;
  const summary = { offline: 0, monitors: 0, cleaned: 0 };

  try {
    const settings = await getSettings();
    const now = Date.now();
    const offlineThresholdMs =
      Number(settings.offlineThresholdSeconds || 180) * 1000;

    const servers = await db.prepare(`
      SELECT id, name, last_seen_at, enabled FROM servers
    `).all() as any[];

    for (const server of servers) {
      if (!server.enabled) continue;
      const lastSeen = Number(server.last_seen_at || 0);
      const offline = !lastSeen || now - lastSeen > offlineThresholdMs;
      const dedupeKey = `server:${server.id}:offline`;

      if (offline) {
        summary.offline += 1;
        const minutes = lastSeen ? Math.round((now - lastSeen) / 60000) : null;
        await raiseAlert({
          dedupeKey,
          serverId: server.id,
          type: 'server_offline',
          severity: 'critical',
          title: `${server.name} 离线`,
          message: lastSeen
            ? `已超过阈值未上报，最近一次上报在 ${minutes} 分钟前。`
            : '服务器尚未完成首次上报。',
          context: { lastSeen, thresholdMs: offlineThresholdMs },
        });
      } else {
        await resolveAlert(dedupeKey, `${server.name} 已恢复上报`);
      }
    }

    const failureThreshold = Number(settings.httpFailureThreshold || 3);
    const monitors = await db.prepare(`
      SELECT * FROM monitors
      WHERE enabled = 1
        AND (last_checked_at IS NULL OR last_checked_at + interval_seconds * 1000 <= ?)
      ORDER BY last_checked_at ASC
      LIMIT 20
    `).all(now) as any[];

    for (const monitor of monitors) {
      summary.monitors += 1;
      await checkHttpMonitor(monitor, monitor.failure_threshold || failureThreshold);
    }

    const rawDays = Number(settings.rawRetentionDays || 7);
    const checkDays = Number(settings.checkRetentionDays || 7);
    const rawResult = await db.prepare(`
      DELETE FROM metrics_raw WHERE received_at < ?
    `).run(now - rawDays * 86400_000);
    const checkResult = await db.prepare(`
      DELETE FROM check_results WHERE checked_at < ?
    `).run(now - checkDays * 86400_000);
    summary.cleaned = Number(rawResult.changes) + Number(checkResult.changes);

    return summary;
  } finally {
    running = false;
  }
}
