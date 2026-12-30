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

function trafficUsageBytes(info: any): number {
  const manualTotal = Number(info.traffic_used_bytes || 0);
  if (manualTotal > 0) return manualTotal;

  const rx = Number(info.traffic_rx_bytes || 0);
  const tx = Number(info.traffic_tx_bytes || 0);
  if (info.traffic_mode === 'inbound') return rx;
  if (info.traffic_mode === 'outbound') return tx;
  return rx + tx;
}

export async function evaluateServiceInfo(info: any, now = Date.now()) {
  if (!info?.server_id) return;
  const name = info.name || '服务器';

  if (info.due_at) {
    const dueAt = Number(info.due_at);
    const reminderDays = Math.max(0, Number(info.reminder_days ?? 7));
    const daysToDue = Math.ceil((dueAt - now) / 86400_000);
    const dueKey = `server:${info.server_id}:billing_due`;
    const overdueKey = `server:${info.server_id}:billing_overdue`;

    if (dueAt < now && !info.auto_renew) {
      await resolveAlert(dueKey);
      await raiseAlert({
        dedupeKey: overdueKey,
        serverId: info.server_id,
        type: 'billing_overdue',
        severity: 'critical',
        title: `${name} 账单可能已到期`,
        message: `到期时间为 ${new Date(dueAt).toLocaleDateString('zh-CN')}，且未开启自动续费，请及时确认续费状态。`,
        context: { dueAt, autoRenew: !!info.auto_renew },
      });
    } else if (daysToDue <= reminderDays) {
      await resolveAlert(overdueKey);
      await raiseAlert({
        dedupeKey: dueKey,
        serverId: info.server_id,
        type: 'billing_due',
        severity: daysToDue <= 1 ? 'critical' : 'warning',
        title: `${name} 即将续费/到期`,
        message: info.auto_renew
          ? `续费日期为 ${new Date(dueAt).toLocaleDateString('zh-CN')}，已开启自动续费。`
          : `将在 ${Math.max(0, daysToDue)} 天后到期（${new Date(dueAt).toLocaleDateString('zh-CN')}），请及时续费。`,
        context: { dueAt, daysToDue, autoRenew: !!info.auto_renew },
      });
    } else {
      await resolveAlert(dueKey);
      await resolveAlert(overdueKey);
    }
  }

  const quota = Number(info.traffic_quota_bytes || 0);
  if (quota > 0) {
    const used = trafficUsageBytes(info);
    const threshold = Math.min(100, Math.max(1, Number(info.traffic_alert_percent ?? 85)));
    const percent = used / quota * 100;
    const key = `server:${info.server_id}:traffic_quota`;

    if (percent >= threshold) {
      await raiseAlert({
        dedupeKey: key,
        serverId: info.server_id,
        type: 'traffic_quota',
        severity: percent >= 95 ? 'critical' : 'warning',
        title: `${name} 流量用量达到阈值`,
        message: `当前用量约 ${percent.toFixed(1)}%，告警阈值 ${threshold}%。`,
        context: { used, quota, percent, threshold, mode: info.traffic_mode },
      });
    } else if (percent <= Math.max(0, threshold - 5)) {
      await resolveAlert(key, `${name} 流量用量已低于告警恢复阈值。`);
    }
  }
}

export async function evaluateDomainAsset(asset: any, now = Date.now()) {
  if (!asset?.id || !asset?.domain) return;

  const label = asset.domain;
  const monitorId = asset.monitor_id || null;
  const reminderDays = Math.max(0, Number(asset.reminder_days ?? 30));

  if (asset.registrar_expires_at) {
    const expiresAt = Number(asset.registrar_expires_at);
    const daysToExpiry = Math.ceil((expiresAt - now) / 86400_000);
    const dueKey = `domain:${asset.id}:domain_due`;
    const overdueKey = `domain:${asset.id}:domain_overdue`;

    if (expiresAt < now && !asset.auto_renew) {
      await resolveAlert(dueKey);
      await raiseAlert({
        dedupeKey: overdueKey,
        monitorId,
        type: 'domain_overdue',
        severity: 'critical',
        title: `域名 ${label} 已到期`,
        message: `域名到期时间为 ${new Date(expiresAt).toLocaleDateString('zh-CN')}，且未开启自动续费，请尽快确认续费状态。`,
        context: { domain: label, expiresAt, autoRenew: !!asset.auto_renew },
      });
    } else if (daysToExpiry <= reminderDays) {
      await resolveAlert(overdueKey);
      await raiseAlert({
        dedupeKey: dueKey,
        monitorId,
        type: 'domain_due',
        severity: daysToExpiry <= 3 ? 'critical' : 'warning',
        title: `域名 ${label} 即将到期`,
        message: asset.auto_renew
          ? `域名将在 ${Math.max(0, daysToExpiry)} 天后到期，已标记自动续费，请确认注册商扣款与续费状态。`
          : `域名将在 ${Math.max(0, daysToExpiry)} 天后到期（${new Date(expiresAt).toLocaleDateString('zh-CN')}），请及时续费。`,
        context: { domain: label, expiresAt, daysToExpiry, autoRenew: !!asset.auto_renew },
      });
    } else {
      await resolveAlert(dueKey);
      await resolveAlert(overdueKey);
    }
  }

  if (asset.cert_expires_at) {
    const expiresAt = Number(asset.cert_expires_at);
    const daysToExpiry = Math.ceil((expiresAt - now) / 86400_000);
    const dueKey = `domain:${asset.id}:cert_due`;
    const expiredKey = `domain:${asset.id}:cert_expired`;

    if (expiresAt < now) {
      await resolveAlert(dueKey);
      await raiseAlert({
        dedupeKey: expiredKey,
        monitorId,
        type: 'cert_expired',
        severity: 'critical',
        title: `域名 ${label} 的 HTTPS 证书已过期`,
        message: `证书到期时间为 ${new Date(expiresAt).toLocaleDateString('zh-CN')}，请尽快续期。`,
        context: { domain: label, expiresAt, issuer: asset.cert_issuer || null },
      });
    } else if (daysToExpiry <= Math.max(reminderDays, 21)) {
      await resolveAlert(expiredKey);
      await raiseAlert({
        dedupeKey: dueKey,
        monitorId,
        type: 'cert_due',
        severity: daysToExpiry <= 7 ? 'critical' : 'warning',
        title: `域名 ${label} 的 HTTPS 证书即将过期`,
        message: `证书将在 ${daysToExpiry} 天后到期（${new Date(expiresAt).toLocaleDateString('zh-CN')}），请及时续期。`,
        context: { domain: label, expiresAt, daysToExpiry, issuer: asset.cert_issuer || null },
      });
    } else {
      await resolveAlert(dueKey);
      await resolveAlert(expiredKey);
    }
  }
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

    const serviceInfos = await db.prepare(`
      SELECT i.*, s.name
      FROM server_service_info i
      JOIN servers s ON s.id = i.server_id
      WHERE s.enabled = 1
        AND (i.due_at IS NOT NULL OR i.traffic_quota_bytes IS NOT NULL)
    `).all() as any[];
    for (const info of serviceInfos) {
      await evaluateServiceInfo(info, now);
    }

    const domainAssets = await db.prepare(`
      SELECT * FROM domain_assets
      WHERE registrar_expires_at IS NOT NULL OR cert_expires_at IS NOT NULL
    `).all() as any[];
    for (const asset of domainAssets) {
      await evaluateDomainAsset(asset, now);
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
