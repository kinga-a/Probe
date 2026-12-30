import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function loadDotEnv() {
  for (const file of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../.env')]) {
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8');
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const index = trimmed.indexOf('=');
      if (index < 0) continue;
      const key = trimmed.slice(0, index).trim();
      let value = trimmed.slice(index + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) process.env[key] = value;
    }
    break;
  }
}

loadDotEnv();

const dataDir = resolve(process.cwd(), process.env.DATA_DIR || './data');

export const config = {
  port: Number(process.env.PORT || 8787),
  dataDir,
  dbPath: resolve(dataDir, process.env.DB_FILE || 'edgeprobe.db'),
  adminUsername: process.env.ADMIN_USERNAME || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  sessionSecret: process.env.SESSION_SECRET || 'edgeprobe-dev-session-secret-change-me',
  cronSecret: process.env.CRON_SECRET || '',
  statusPassword: process.env.STATUS_PASSWORD || '',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  offlineThresholdSeconds: Number(process.env.OFFLINE_THRESHOLD_SECONDS || 180),
  rawRetentionDays: Number(process.env.RAW_RETENTION_DAYS || 7),
  checkRetentionDays: Number(process.env.CHECK_RETENTION_DAYS || 7),
  webDistPath: resolve(process.cwd(), process.env.WEB_DIST || '../web/dist'),
};

export function refreshConfigFromEnv() {
  config.adminUsername = process.env.ADMIN_USERNAME || config.adminUsername;
  config.adminPassword = process.env.ADMIN_PASSWORD || config.adminPassword;
  config.sessionSecret = process.env.SESSION_SECRET || config.sessionSecret;
  config.cronSecret = process.env.CRON_SECRET || config.cronSecret;
  config.statusPassword = process.env.STATUS_PASSWORD || config.statusPassword;
  config.cookieSecure = process.env.COOKIE_SECURE === 'true';
  config.offlineThresholdSeconds = Number(process.env.OFFLINE_THRESHOLD_SECONDS || config.offlineThresholdSeconds);
  config.rawRetentionDays = Number(process.env.RAW_RETENTION_DAYS || config.rawRetentionDays);
  config.checkRetentionDays = Number(process.env.CHECK_RETENTION_DAYS || config.checkRetentionDays);
}
