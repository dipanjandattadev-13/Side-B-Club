/* SIDE B CLUB - shared guard for every /api/admin/* function (server/admin-route.js).
   Nothing in api/admin/*.js may run without going through defineAdminRoute():

     1. ADMIN_ENABLED must be exactly "true" (otherwise every route is a 404)
     2. method allow-list
     3. Redis configured
     4. session required (unless the route is explicitly public: login/callback)
     5. mutations: Origin match + per-session CSRF header + same-origin fetch
     6. optional recent-login (10 min) for publish / rollback / delete
     7. optional rate limit
     8. JSON body, max 100 KB, application/json only

   The handler receives one context object and returns { status, body, headers }
   or { redirect, headers }. No handler ever echoes secrets or stack traces. */

import { HttpError, sendJson, redirect, readJsonBody, getHeader, clientIp } from './http.js';
import { redisFromEnv } from './redis.js';
import { cloudinaryFromEnv } from './cloudinary.js';
import { readSession, isRecentLogin, safeEqual } from './session.js';
import { rateLimit } from './rate-limit.js';
import { publicOrigin } from './auth.js';

/** Admin routes only exist when explicitly enabled in the environment. */
export function isAdminEnabled(env) {
  return env?.ADMIN_ENABLED === 'true';
}

/** Origin header must exactly match this deployment's public origin. */
export function checkOrigin(req, env) {
  const origin = getHeader(req, 'origin').trim();
  const expected = publicOrigin(req, env);
  if (!origin || !expected || !safeEqual(origin.replace(/\/+$/, ''), expected)) {
    throw new HttpError(403, 'Cross-origin request refused', 'bad_origin');
  }
  const fetchSite = getHeader(req, 'sec-fetch-site').trim().toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    throw new HttpError(403, 'Cross-site request refused', 'bad_origin');
  }
}

/** Origin + custom CSRF header tied to this session. */
export function requireCsrf(req, session, env) {
  checkOrigin(req, env);
  const token = getHeader(req, 'x-sbc-csrf').trim();
  if (!session?.csrf || !safeEqual(token, session.csrf)) {
    throw new HttpError(403, 'Missing or invalid CSRF token', 'bad_csrf');
  }
}

/**
 * Wrap a handler with every admin guard.
 * @param {{
 *   methods: string[],
 *   public?: boolean,
 *   mutation?: boolean,
 *   recentLogin?: boolean,
 *   rateLimit?: { name: string, limit: number, windowSec: number, by: 'ip' | 'session' },
 *   handler: (ctx: any) => Promise<{ status?: number, body?: any, headers?: Record<string,string>, redirect?: string }>
 * }} spec
 */
export function defineAdminRoute(spec) {
  const methods = spec.methods.map((method) => method.toUpperCase());
  const isPublic = Boolean(spec.public);
  const mutation = Boolean(spec.mutation);
  const recentLogin = Boolean(spec.recentLogin);
  const limitSpec = spec.rateLimit || null;

  return async function adminRoute(req, res, deps = {}) {
    const env = deps.env || process.env;
    try {
      if (!isAdminEnabled(env)) throw new HttpError(404, 'Not found', 'not_found');
      const method = String(req.method || 'GET').toUpperCase();
      if (!methods.includes(method)) {
        res.setHeader('Allow', methods.join(', '));
        throw new HttpError(405, 'Method not allowed', 'method_not_allowed');
      }
      const now = deps.now ?? Date.now();
      const redis = deps.redis !== undefined ? deps.redis : redisFromEnv(env);
      if (!redis) throw new HttpError(503, 'Admin is not configured on this deployment', 'not_configured');

      let session = null;
      if (!isPublic) {
        session = await readSession(redis, req, now);
        if (!session) throw new HttpError(401, 'Sign in required', 'unauthenticated');
      }
      if (mutation) {
        requireCsrf(req, session, env);
        if (recentLogin && !isRecentLogin(session, now)) {
          throw new HttpError(403, 'Please sign in again to confirm this action', 'recent_login_required');
        }
      }
      if (limitSpec) {
        const id = limitSpec.by === 'ip' ? clientIp(req) : session.id;
        const result = await rateLimit(redis, {
          name: limitSpec.name,
          limit: limitSpec.limit,
          windowSec: limitSpec.windowSec,
          id,
          now,
        });
        if (!result.ok) {
          res.setHeader('Retry-After', String(result.retryAfter));
          throw new HttpError(429, 'Too many requests. Please wait a moment and try again.', 'rate_limited');
        }
      }

      const body = mutation && method !== 'DELETE' ? await readJsonBody(req) : null;
      const ctx = {
        req,
        res,
        env,
        redis,
        session,
        body,
        now,
        deps,
        cloud: deps.cloud || cloudinaryFromEnv(env),
        fetchImpl: deps.fetchImpl || fetch,
      };
      const result = (await spec.handler(ctx)) || {};
      if (result.redirect) {
        redirect(res, result.redirect, result.headers || {});
        return;
      }
      sendJson(res, result.status ?? 200, result.body ?? { ok: true }, result.headers || {});
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(res, error.status, { error: error.message, code: error.code });
        return;
      }
      console.error('[admin api] unexpected error:', error?.message || error);
      sendJson(res, 500, { error: 'Unexpected server error', code: 'server_error' });
    }
  };
}
