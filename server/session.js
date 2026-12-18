/* SIDE B CLUB - admin sessions (server/session.js).
   Sessions live in Upstash Redis under sbc:session:<id> with an 8 hour maximum
   lifetime and a 30 minute idle timeout. The cookie is HttpOnly, Secure and
   SameSite=Lax (Lax so the GitHub OAuth redirect back to /api/admin/callback
   still carries the short-lived state cookie). Each session carries its own
   CSRF token; privileged actions additionally require a login in the last
   10 minutes. */

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { getHeader } from './http.js';

export const SESSION_COOKIE = 'sbc_session';
export const STATE_COOKIE = 'sbc_oauth_state';
export const SESSION_MAX_AGE_SEC = 8 * 60 * 60;
export const SESSION_MAX_MS = SESSION_MAX_AGE_SEC * 1000;
export const SESSION_IDLE_MS = 30 * 60 * 1000;
export const RECENT_LOGIN_MS = 10 * 60 * 1000;
export const STATE_MAX_AGE_SEC = 10 * 60;

export const sessionKey = (id) => `sbc:session:${id}`;

/** Constant-time string comparison that never throws on length mismatch. */
export function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ''), 'utf8');
  const right = Buffer.from(String(b ?? ''), 'utf8');
  if (left.length === 0 || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function serializeCookie(name, value, { maxAge } = {}) {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'Secure', 'SameSite=Lax'];
  if (Number.isFinite(maxAge)) parts.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
  return parts.join('; ');
}

export function clearCookie(name) {
  return `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

/** Parse the Cookie header into a plain object. */
export function parseCookies(req) {
  const header = getHeader(req, 'cookie');
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

/**
 * Create and persist a new session for an authenticated GitHub owner.
 * @param {{ command: Function }} redis
 * @param {{ id: number|string, login: string }} user
 * @param {number} [now]
 */
export async function createSession(redis, user, now = Date.now(), random = randomBytes) {
  const id = random(32).toString('hex');
  const csrf = random(32).toString('hex');
  const session = {
    userId: String(user.id),
    login: String(user.login || ''),
    loginAt: now,
    lastSeenAt: now,
    csrf,
  };
  await redis.command('SET', sessionKey(id), JSON.stringify(session), 'EX', String(SESSION_MAX_AGE_SEC));
  return { id, ...session };
}

/**
 * Read the session cookie and load a valid session. Returns null for missing,
 * malformed, expired (8 h) or idle (30 min) sessions. A valid session has its
 * idle timer refreshed.
 * @param {{ command: Function }} redis
 * @param {object} req
 * @param {number} [now]
 */
export async function readSession(redis, req, now = Date.now()) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const raw = await redis.command('GET', sessionKey(token));
  if (!raw) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    !data ||
    typeof data !== 'object' ||
    typeof data.loginAt !== 'number' ||
    typeof data.lastSeenAt !== 'number' ||
    typeof data.csrf !== 'string' ||
    data.csrf.length < 32
  ) {
    await redis.command('DEL', sessionKey(token));
    return null;
  }
  if (now - data.loginAt > SESSION_MAX_MS || now - data.lastSeenAt > SESSION_IDLE_MS || now < data.loginAt - 60_000) {
    await redis.command('DEL', sessionKey(token));
    return null;
  }
  const refreshed = { ...data, lastSeenAt: now };
  await redis.command('SET', sessionKey(token), JSON.stringify(refreshed), 'EX', String(SESSION_MAX_AGE_SEC));
  return { id: token, ...refreshed };
}

/** Delete a session (logout). */
export async function destroySession(redis, id) {
  if (!id) return;
  await redis.command('DEL', sessionKey(id));
}

/** True when the session logged in within the last 10 minutes. */
export function isRecentLogin(session, now = Date.now()) {
  return Boolean(session) && now - session.loginAt <= RECENT_LOGIN_MS && now >= session.loginAt - 60_000;
}
