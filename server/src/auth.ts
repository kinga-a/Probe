import { createMiddleware } from 'hono/factory';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { db } from './db.js';
import { randomToken, sha256 } from './crypto.js';
import { config } from './config.js';
import type { AppVariables } from './types.js';

export const SESSION_COOKIE = 'ep_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export async function createSession(adminId: string): Promise<string> {
  const token = randomToken('epsess');
  const now = Date.now();
  await db.prepare(`
    INSERT INTO sessions(token_hash, admin_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(sha256(token), adminId, now + SESSION_TTL_MS, now);
  return token;
}

export function setSessionCookie(c: Parameters<typeof setCookie>[0], token: string) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export function clearSessionCookie(c: Parameters<typeof deleteCookie>[0]) {
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

export const authMiddleware = createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return c.json({ error: '未登录' }, 401);

  const row = await db.prepare(`
    SELECT s.admin_id, a.username, s.expires_at
    FROM sessions s
    JOIN admins a ON a.id = s.admin_id
    WHERE s.token_hash = ?
  `).get(sha256(token)) as { admin_id: string; username: string; expires_at: number } | undefined;

  if (!row || row.expires_at < Date.now()) {
    clearSessionCookie(c);
    return c.json({ error: '登录已过期' }, 401);
  }

  c.set('adminId', row.admin_id);
  c.set('username', row.username);
  await next();
});
