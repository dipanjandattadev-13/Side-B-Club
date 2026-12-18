import { describe, it, expect, vi } from 'vitest';
import { defineAdminRoute, isAdminEnabled, checkOrigin, requireCsrf } from '../../server/admin-route.js';
import { HttpError } from '../../server/http.js';
import {
  baseEnv,
  createFakeRedis,
  createReq,
  createRes,
  invoke,
  seedSession,
  cookieFor,
  mutationHeaders,
  CSRF,
  SESSION_ID,
} from './helpers.js';

const NOW = Date.now();

function setup(overrides = {}) {
  const redis = createFakeRedis();
  const deps = { env: baseEnv(), redis, now: NOW, ...overrides.deps };
  return { redis, deps };
}

describe('admin route guards', () => {
  it('isAdminEnabled requires exactly "true"', () => {
    expect(isAdminEnabled({ ADMIN_ENABLED: 'true' })).toBe(true);
    expect(isAdminEnabled({ ADMIN_ENABLED: 'TRUE' })).toBe(false);
    expect(isAdminEnabled({ ADMIN_ENABLED: '1' })).toBe(false);
    expect(isAdminEnabled({})).toBe(false);
    expect(isAdminEnabled(null)).toBe(false);
  });

  it('returns 404 for every route unless ADMIN_ENABLED is true', async () => {
    const handler = vi.fn(async () => ({ status: 200, body: { ok: true } }));
    const route = defineAdminRoute({ methods: ['GET'], handler });
    const { redis } = setup();
    for (const flag of [undefined, 'false', 'TRUE', '']) {
      const { status, body } = await invoke(route, createReq(), {
        env: baseEnv({ ADMIN_ENABLED: flag }),
        redis,
        now: NOW,
      });
      expect(status).toBe(404);
      expect(body).toEqual({ error: 'Not found', code: 'not_found' });
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it('rejects unsupported methods with 405 and an Allow header', async () => {
    const route = defineAdminRoute({ methods: ['GET', 'PUT'], handler: async () => ({}) });
    const { status, headers, body } = await invoke(route, createReq({ method: 'POST' }), setup().deps);
    expect(status).toBe(405);
    expect(headers.get('allow').value).toBe('GET, PUT');
    expect(body.code).toBe('method_not_allowed');
  });

  it('returns 503 when Redis is not configured', async () => {
    const route = defineAdminRoute({ methods: ['GET'], handler: async () => ({}) });
    const { status, body } = await invoke(route, createReq(), { env: baseEnv(), redis: null, now: NOW });
    expect(status).toBe(503);
    expect(body.code).toBe('not_configured');
  });

  it('requires a valid session on private routes', async () => {
    const handler = vi.fn(async () => ({ status: 200, body: { ok: true } }));
    const route = defineAdminRoute({ methods: ['GET'], handler });
    const { redis, deps } = setup();

    const noCookie = await invoke(route, createReq(), deps);
    expect(noCookie.status).toBe(401);
    expect(noCookie.body).toEqual({ error: 'Sign in required', code: 'unauthenticated' });

    const unknown = await invoke(route, createReq({ headers: { cookie: cookieFor('c'.repeat(64)) } }), deps);
    expect(unknown.status).toBe(401);

    const expired = await seedSession(redis, { now: NOW, loginAt: NOW - 9 * 60 * 60 * 1000, lastSeenAt: NOW - 1000 });
    const expiredRes = await invoke(route, createReq({ headers: { cookie: cookieFor(expired.id) } }), deps);
    expect(expiredRes.status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
  });

  it('lets public routes through without a session', async () => {
    const route = defineAdminRoute({
      methods: ['GET'],
      public: true,
      handler: async ({ session }) => ({ status: 200, body: { hasSession: Boolean(session) } }),
    });
    const { status, body } = await invoke(route, createReq(), setup().deps);
    expect(status).toBe(200);
    expect(body).toEqual({ hasSession: false });
  });

  it('passes the session to the handler and sets no-store headers', async () => {
    const { redis, deps } = setup();
    await seedSession(redis, { now: NOW });
    const route = defineAdminRoute({
      methods: ['GET'],
      handler: async ({ session, now, env }) => ({
        status: 200,
        body: {
          login: session.login,
          id: session.id,
          csrf: session.csrf,
          now: now === NOW,
          enabled: env.ADMIN_ENABLED,
        },
        headers: { 'X-Reply': 'yes' },
      }),
    });
    const { status, body, headers } = await invoke(
      route,
      createReq({ headers: { cookie: cookieFor(SESSION_ID) } }),
      deps,
    );
    expect(status).toBe(200);
    expect(body).toEqual({ login: 'datta', id: SESSION_ID, csrf: CSRF, now: true, enabled: 'true' });
    expect(headers.get('x-reply').value).toBe('yes');
    expect(headers.get('cache-control').value).toBe('no-store, max-age=0');
    expect(headers.get('x-content-type-options').value).toBe('nosniff');
  });

  describe('mutation guards', () => {
    const build = () =>
      defineAdminRoute({
        methods: ['POST'],
        mutation: true,
        handler: async ({ body }) => ({ status: 200, body: { received: body } }),
      });

    it('requires a matching Origin and same-origin fetch metadata', async () => {
      const route = build();
      const { redis, deps } = setup();
      await seedSession(redis, { now: NOW });

      const noOrigin = await invoke(
        route,
        createReq({ method: 'POST', headers: mutationHeaders({ origin: '' }), body: {} }),
        deps,
      );
      expect(noOrigin.status).toBe(403);
      expect(noOrigin.body.code).toBe('bad_origin');

      const wrongOrigin = await invoke(
        route,
        createReq({ method: 'POST', headers: mutationHeaders({ origin: 'https://evil.test' }), body: {} }),
        deps,
      );
      expect(wrongOrigin.status).toBe(403);
      expect(wrongOrigin.body.code).toBe('bad_origin');

      const crossSite = await invoke(
        route,
        createReq({ method: 'POST', headers: mutationHeaders({ 'sec-fetch-site': 'cross-site' }), body: {} }),
        deps,
      );
      expect(crossSite.status).toBe(403);
      expect(crossSite.body.code).toBe('bad_origin');

      const trailingSlash = await invoke(
        route,
        createReq({ method: 'POST', headers: mutationHeaders({ origin: 'https://club.test/' }), body: { ok: 1 } }),
        deps,
      );
      expect(trailingSlash.status).toBe(200);
    });

    it('requires the per-session CSRF header', async () => {
      const route = build();
      const { redis, deps } = setup();
      await seedSession(redis, { now: NOW });
      for (const token of ['', 'wrong', 'a'.repeat(63), CSRF.toUpperCase()]) {
        const { status, body } = await invoke(
          route,
          createReq({ method: 'POST', headers: mutationHeaders({ 'x-sbc-csrf': token }), body: {} }),
          deps,
        );
        expect(status, token).toBe(403);
        expect(body.code).toBe('bad_csrf');
      }
      const good = await invoke(route, createReq({ method: 'POST', headers: mutationHeaders(), body: { a: 1 } }), deps);
      expect(good.status).toBe(200);
      expect(good.body).toEqual({ received: { a: 1 } });
    });

    it('rejects an unauthenticated mutation before checking CSRF', async () => {
      const route = build();
      const { status, body } = await invoke(
        route,
        createReq({
          method: 'POST',
          headers: { origin: 'https://club.test', 'content-type': 'application/json' },
          body: {},
        }),
        setup().deps,
      );
      expect(status).toBe(401);
      expect(body.code).toBe('unauthenticated');
    });

    it('requires a recent login for privileged actions', async () => {
      const route = defineAdminRoute({
        methods: ['POST'],
        mutation: true,
        recentLogin: true,
        handler: async () => ({ status: 200, body: { ok: true } }),
      });
      const { redis, deps } = setup();
      await seedSession(redis, { now: NOW, loginAt: NOW - 11 * 60 * 1000 });
      const stale = await invoke(route, createReq({ method: 'POST', headers: mutationHeaders(), body: {} }), deps);
      expect(stale.status).toBe(403);
      expect(stale.body.code).toBe('recent_login_required');

      await seedSession(redis, { now: NOW, loginAt: NOW - 2 * 60 * 1000 });
      const fresh = await invoke(route, createReq({ method: 'POST', headers: mutationHeaders(), body: {} }), deps);
      expect(fresh.status).toBe(200);
    });

    it('enforces JSON body limits and content type', async () => {
      const route = build();
      const { redis, deps } = setup();
      await seedSession(redis, { now: NOW });

      const wrongType = await invoke(
        route,
        createReq({ method: 'POST', headers: mutationHeaders({ 'content-type': 'text/plain' }), body: '{}' }),
        deps,
      );
      expect(wrongType.status).toBe(415);
      expect(wrongType.body.code).toBe('unsupported_media_type');

      const badJson = await invoke(
        route,
        createReq({ method: 'POST', headers: mutationHeaders(), body: '{"broken"' }),
        deps,
      );
      expect(badJson.status).toBe(400);
      expect(badJson.body.code).toBe('bad_json');

      const huge = await invoke(
        route,
        createReq({
          method: 'POST',
          headers: mutationHeaders(),
          body: JSON.stringify({ payload: 'x'.repeat(101 * 1024) }),
        }),
        deps,
      );
      expect(huge.status).toBe(413);
      expect(huge.body.code).toBe('body_too_large');
    });

    it('skips body parsing for DELETE mutations', async () => {
      const route = defineAdminRoute({
        methods: ['DELETE'],
        mutation: true,
        handler: async ({ body }) => ({ status: 200, body: { bodyIsNull: body === null } }),
      });
      const { redis, deps } = setup();
      await seedSession(redis, { now: NOW });
      const { status, body } = await invoke(
        route,
        createReq({ method: 'DELETE', headers: mutationHeaders({ 'content-type': '' }) }),
        deps,
      );
      expect(status).toBe(200);
      expect(body).toEqual({ bodyIsNull: true });
    });
  });

  it('rate limits with a 429 and Retry-After header', async () => {
    const handler = vi.fn(async () => ({ status: 200, body: { ok: true } }));
    const route = defineAdminRoute({
      methods: ['GET'],
      public: true,
      rateLimit: { name: 'probe', limit: 2, windowSec: 60, by: 'ip' },
      handler,
    });
    const { deps } = setup();
    const req = createReq({ headers: { 'x-forwarded-for': '203.0.113.7' } });
    expect((await invoke(route, req, deps)).status).toBe(200);
    expect((await invoke(route, req, deps)).status).toBe(200);
    const blocked = await invoke(route, req, deps);
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('rate_limited');
    expect(Number(blocked.headers.get('retry-after').value)).toBeGreaterThan(0);
    expect(handler).toHaveBeenCalledTimes(2);

    const otherIp = await invoke(route, createReq({ headers: { 'x-forwarded-for': '203.0.113.8' } }), deps);
    expect(otherIp.status).toBe(200);
  });

  it('supports redirect results with headers', async () => {
    const route = defineAdminRoute({
      methods: ['GET'],
      public: true,
      handler: async () => ({ redirect: 'https://example.com/next', headers: { 'Set-Cookie': 'a=b; HttpOnly' } }),
    });
    const { status, headers } = await invoke(route, createReq(), setup().deps);
    expect(status).toBe(302);
    expect(headers.get('location').value).toBe('https://example.com/next');
    expect(headers.get('set-cookie').value).toBe('a=b; HttpOnly');
    expect(headers.get('cache-control').value).toBe('no-store, max-age=0');
  });

  it('turns HttpError into a safe JSON error and hides unexpected errors', async () => {
    const safe = defineAdminRoute({
      methods: ['GET'],
      public: true,
      handler: async () => {
        throw new HttpError(418, 'Teapot', 'teapot');
      },
    });
    const safeRes = await invoke(safe, createReq(), setup().deps);
    expect(safeRes.status).toBe(418);
    expect(safeRes.body).toEqual({ error: 'Teapot', code: 'teapot' });

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = defineAdminRoute({
      methods: ['GET'],
      public: true,
      handler: async () => {
        throw new Error('secret token leak');
      },
    });
    const brokenRes = await invoke(broken, createReq(), setup().deps);
    expect(brokenRes.status).toBe(500);
    expect(brokenRes.body).toEqual({ error: 'Unexpected server error', code: 'server_error' });
    expect(brokenRes.res.body).not.toContain('secret token leak');
    consoleSpy.mockRestore();
  });

  it('checkOrigin and requireCsrf can be used directly', () => {
    const env = baseEnv();
    const req = createReq({ headers: { origin: 'https://club.test', 'sec-fetch-site': 'none' } });
    expect(() => checkOrigin(req, env)).not.toThrow();
    expect(() =>
      checkOrigin(createReq({ headers: { origin: 'https://club.test', 'sec-fetch-site': 'same-site' } }), env),
    ).toThrow(HttpError);
    expect(() => requireCsrf(createReq({ headers: { origin: 'https://club.test' } }), { csrf: CSRF }, env)).toThrow(
      HttpError,
    );
    expect(() =>
      requireCsrf(createReq({ headers: { origin: 'https://club.test', 'x-sbc-csrf': CSRF } }), { csrf: CSRF }, env),
    ).not.toThrow();
  });

  it('reports request state through createRes helpers', () => {
    const res = createRes();
    res.setHeader('X-A', 1);
    expect(res.getHeader('x-a')).toBe(1);
    res.end('hi');
    expect(res.body).toBe('hi');
  });
});
