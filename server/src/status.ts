import { timingSafeEqual } from 'node:crypto';
import { createMiddleware } from 'hono/factory';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { config } from './config.js';
import { hmacSha256 } from './crypto.js';

export const STATUS_COOKIE = 'ep_status';
const STATUS_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function signature(expiresAt: number): string {
  return hmacSha256(config.sessionSecret, `edgeprobe-status-auth:${expiresAt}`);
}

export function createStatusToken(): string {
  const expiresAt = Date.now() + STATUS_TTL_MS;
  return `${expiresAt}.${signature(expiresAt)}`;
}

export function verifyStatusToken(token: string | undefined | null): boolean {
  if (!token || !config.statusPassword) return false;
  const [expiresText, sig] = token.split('.');
  const expiresAt = Number(expiresText);
  if (!expiresAt || expiresAt < Date.now() || !sig) return false;

  const expected = signature(expiresAt);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function setStatusCookie(c: Parameters<typeof setCookie>[0]) {
  setCookie(c, STATUS_COOKIE, createStatusToken(), {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'Lax',
    path: '/',
    maxAge: STATUS_TTL_MS / 1000,
  });
}

export function clearStatusCookie(c: Parameters<typeof deleteCookie>[0]) {
  deleteCookie(c, STATUS_COOKIE, { path: '/' });
}

export function verifyStatusPassword(password: string): boolean {
  const expected = config.statusPassword;
  if (!expected || !password) return false;
  const a = Buffer.from(password);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const statusAuthMiddleware = createMiddleware(async (c, next) => {
  if (!verifyStatusToken(getCookie(c, STATUS_COOKIE))) {
    return c.json({ error: '状态页访问密码无效或已过期', code: 'status_unauthorized' }, 401);
  }
  await next();
});
