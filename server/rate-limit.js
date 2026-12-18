/* SIDE B CLUB - fixed-window rate limits backed by Redis (server/rate-limit.js).
   Each bucket key includes the window number, so keys expire on their own and
   a request never extends another window. Limits are enforced by the caller. */

/**
 * @param {{ command: Function }} redis
 * @param {{ name: string, id: string, limit: number, windowSec: number, now?: number }} options
 * @returns {Promise<{ ok: boolean, count: number, limit: number, retryAfter: number }>}
 */
export async function rateLimit(redis, { name, id, limit, windowSec, now = Date.now() }) {
  const seconds = Math.floor(now / 1000);
  const windowNumber = Math.floor(seconds / windowSec);
  const key = `sbc:rl:${name}:${id}:${windowNumber}`;
  const count = Number(await redis.command('INCR', key));
  if (count === 1) await redis.command('EXPIRE', key, String(windowSec));
  const retryAfter = windowSec - (seconds % windowSec);
  return { ok: count <= limit, count: Number.isFinite(count) ? count : limit + 1, limit, retryAfter };
}

/** Rate limit definitions from the brief. */
export const LIMITS = Object.freeze({
  /** Login attempts per IP: 5 per 15 minutes. */
  login: Object.freeze({ name: 'login', limit: 5, windowSec: 15 * 60 }),
  /** Signed uploads per session: 10 per minute. */
  signUpload: Object.freeze({ name: 'sign-upload', limit: 10, windowSec: 60 }),
  /** Any slot or product edit per session: 60 per minute. */
  edit: Object.freeze({ name: 'edit', limit: 60, windowSec: 60 }),
  /** Publishes per session: 6 per hour. */
  publish: Object.freeze({ name: 'publish', limit: 6, windowSec: 60 * 60 }),
});
