import { describe, it, expect } from 'vitest';
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SEC,
  SESSION_IDLE_MS,
  SESSION_MAX_MS,
  RECENT_LOGIN_MS,
  safeEqual,
  serializeCookie,
  clearCookie,
  parseCookies,
  createSession,
  readSession,
  destroySession,
  isRecentLogin,
  sessionKey,
} from '../../server/session.js';
import { rateLimit, LIMITS } from '../../server/rate-limit.js';
import {
  HttpError,
  NO_STORE,
  getHeader,
  sendJson,
  redirect,
  setCookie,
  clientIp,
  readJsonBody,
  MAX_BODY_BYTES,
} from '../../server/http.js';
import { createFakeRedis, createReq, createRes, SESSION_ID, CSRF } from './helpers.js';

const T0 = 1_800_000_000_000;
const hex64 = (char) => char.repeat(64);
let randomCounter = 0;
const deterministicRandom = (size) =>
  Buffer.from(Array.from({ length: size }, (_, index) => (index + randomCounter++) % 256));

describe('session helpers', () => {
  it('compares strings safely', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', '')).toBe(false);
    expect(safeEqual(null, undefined)).toBe(false);
    expect(safeEqual(123, '123')).toBe(true);
  });

  it('serialises hardened cookies', () => {
    const cookie = serializeCookie(SESSION_COOKIE, 'abc', { maxAge: 120 });
    expect(cookie).toBe('sbc_session=abc; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=120');
    expect(serializeCookie('x', 'y')).toBe('x=y; Path=/; HttpOnly; Secure; SameSite=Lax');
    expect(serializeCookie('x', 'y', { maxAge: -5 })).toContain('Max-Age=0');
    expect(clearCookie('sbc_session')).toBe('sbc_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
  });

  it('parses Cookie headers, decoding values and ignoring malformed parts', () => {
    const req = createReq({ headers: { cookie: 'a=1; b=hello%20world; broken; c=%E0%A4%A; =empty' } });
    expect(parseCookies(req)).toEqual({ a: '1', b: 'hello world', c: '%E0%A4%A' });
    expect(parseCookies(createReq())).toEqual({});
  });

  it('uses the documented lifetimes', () => {
    expect(SESSION_MAX_AGE_SEC).toBe(8 * 60 * 60);
    expect(SESSION_MAX_MS).toBe(8 * 60 * 60 * 1000);
    expect(SESSION_IDLE_MS).toBe(30 * 60 * 1000);
    expect(RECENT_LOGIN_MS).toBe(10 * 60 * 1000);
    expect(sessionKey('abc')).toBe('sbc:session:abc');
  });
});

describe('sessions in Redis', () => {
  it('creates a session with an 8 hour expiry and a per-session CSRF token', async () => {
    const redis = createFakeRedis();
    const session = await createSession(redis, { id: 123456, login: 'datta' }, T0, deterministicRandom);
    expect(session.id).toMatch(/^[a-f0-9]+$/);
    expect(session.csrf).toMatch(/^[a-f0-9]+$/);
    expect(session.csrf).not.toBe(session.id);
    expect(session.userId).toBe('123456');
    expect(session.login).toBe('datta');
    expect(session.loginAt).toBe(T0);
    const setCall = redis.calls.find(([cmd]) => cmd === 'SET');
    expect(setCall[1]).toBe(`sbc:session:${session.id}`);
    expect(setCall.at(-2)).toBe('EX');
    expect(setCall.at(-1)).toBe(String(SESSION_MAX_AGE_SEC));
  });

  it('reads a valid session and refreshes its idle timer', async () => {
    const redis = createFakeRedis();
    await redis.command(
      'SET',
      sessionKey(SESSION_ID),
      JSON.stringify({ userId: '1', login: 'datta', loginAt: T0, lastSeenAt: T0, csrf: CSRF }),
    );
    const session = await readSession(
      redis,
      createReq({ headers: { cookie: `sbc_session=${SESSION_ID}` } }),
      T0 + 60_000,
    );
    expect(session).toMatchObject({ id: SESSION_ID, userId: '1', login: 'datta', csrf: CSRF, lastSeenAt: T0 + 60_000 });
    const stored = JSON.parse(redis.store.get(sessionKey(SESSION_ID)));
    expect(stored.lastSeenAt).toBe(T0 + 60_000);
  });

  it('rejects missing, malformed and unknown session cookies', async () => {
    const redis = createFakeRedis();
    expect(await readSession(redis, createReq(), T0)).toBeNull();
    expect(await readSession(redis, createReq({ headers: { cookie: 'sbc_session=short' } }), T0)).toBeNull();
    expect(await readSession(redis, createReq({ headers: { cookie: `sbc_session=${hex64('c')}` } }), T0)).toBeNull();
  });

  it('expires sessions after 8 hours total and after 30 minutes idle', async () => {
    const make = async (lastSeenAt) => {
      const redis = createFakeRedis();
      await redis.command(
        'SET',
        sessionKey(SESSION_ID),
        JSON.stringify({ userId: '1', login: 'datta', loginAt: T0, lastSeenAt, csrf: CSRF }),
      );
      return redis;
    };
    const req = createReq({ headers: { cookie: `sbc_session=${SESSION_ID}` } });

    const expired = await make(T0 + SESSION_MAX_MS - 60_000);
    expect(await readSession(expired, req, T0 + SESSION_MAX_MS + 1)).toBeNull();
    expect(expired.store.has(sessionKey(SESSION_ID))).toBe(false);

    const idle = await make(T0);
    expect(await readSession(idle, req, T0 + SESSION_IDLE_MS + 1)).toBeNull();
    expect(idle.store.has(sessionKey(SESSION_ID))).toBe(false);

    const fresh = await make(T0);
    expect(await readSession(fresh, req, T0 + SESSION_IDLE_MS - 1)).not.toBeNull();
  });

  it('deletes corrupted session records', async () => {
    const redis = createFakeRedis();
    await redis.command('SET', sessionKey(SESSION_ID), JSON.stringify({ userId: '1', csrf: 'too-short' }));
    const req = createReq({ headers: { cookie: `sbc_session=${SESSION_ID}` } });
    expect(await readSession(redis, req, T0)).toBeNull();
    expect(redis.store.has(sessionKey(SESSION_ID))).toBe(false);

    await redis.command('SET', sessionKey(SESSION_ID), '{not json');
    expect(await readSession(redis, req, T0)).toBeNull();
  });

  it('destroys sessions and checks recent login', async () => {
    const redis = createFakeRedis();
    await redis.command('SET', sessionKey(SESSION_ID), '{}');
    await destroySession(redis, SESSION_ID);
    expect(redis.store.has(sessionKey(SESSION_ID))).toBe(false);
    await expect(destroySession(redis, null)).resolves.toBeUndefined();

    expect(isRecentLogin({ loginAt: T0 }, T0 + RECENT_LOGIN_MS)).toBe(true);
    expect(isRecentLogin({ loginAt: T0 }, T0 + RECENT_LOGIN_MS + 1)).toBe(false);
    expect(isRecentLogin({ loginAt: T0 + 120_000 }, T0)).toBe(false);
    expect(isRecentLogin(null, T0)).toBe(false);
  });
});

describe('rate limiting', () => {
  it('allows up to the limit, then blocks until the next window', async () => {
    const redis = createFakeRedis();
    const options = { name: 'login', id: '1.2.3.4', limit: 2, windowSec: 60, now: T0 };
    expect((await rateLimit(redis, options)).ok).toBe(true);
    expect((await rateLimit(redis, options)).ok).toBe(true);
    const blocked = await rateLimit(redis, options);
    expect(blocked.ok).toBe(false);
    expect(blocked.count).toBe(3);
    expect(blocked.retryAfter).toBeGreaterThan(0);
    expect(blocked.retryAfter).toBeLessThanOrEqual(60);

    const firstKey = `sbc:rl:login:1.2.3.4:${Math.floor(T0 / 1000 / 60)}`;
    expect(redis.ttls.get(firstKey)).toBe(60);
    expect(redis.calls.filter(([cmd, key]) => cmd === 'EXPIRE' && key === firstKey)).toHaveLength(1);

    const nextWindow = await rateLimit(redis, { ...options, now: T0 + 60_000 });
    expect(nextWindow.ok).toBe(true);
    expect(nextWindow.count).toBe(1);
  });

  it('exposes the limits from the brief', () => {
    expect(LIMITS.login).toMatchObject({ limit: 5, windowSec: 15 * 60 });
    expect(LIMITS.signUpload).toMatchObject({ limit: 10, windowSec: 60 });
    expect(LIMITS.edit).toMatchObject({ limit: 60, windowSec: 60 });
    expect(LIMITS.publish).toMatchObject({ limit: 6, windowSec: 60 * 60 });
  });
});

describe('http helpers', () => {
  it('reads headers case-insensitively and prefers the first value', () => {
    const req = createReq({ headers: { 'X-Test': ['a', 'b'], 'Content-Type': 'application/json' } });
    expect(getHeader(req, 'x-test')).toBe('a, b');
    expect(getHeader(req, 'CONTENT-TYPE')).toBe('application/json');
    expect(getHeader(req, 'missing')).toBe('');
    expect(getHeader(null, 'x')).toBe('');
  });

  it('sends uncached JSON with security headers and custom headers', () => {
    const res = createRes();
    sendJson(res, 201, { ok: true }, { 'X-Custom': 'yes', 'X-Skip': undefined });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ ok: true });
    expect(res.getHeader('content-type')).toBe('application/json; charset=utf-8');
    expect(res.getHeader('cache-control')).toBe(NO_STORE);
    expect(res.getHeader('x-content-type-options')).toBe('nosniff');
    expect(res.getHeader('referrer-policy')).toBe('no-referrer');
    expect(res.getHeader('x-custom')).toBe('yes');
    expect(res.headers.has('x-skip')).toBe(false);
  });

  it('redirects with no-store headers and appends cookies', () => {
    const res = createRes();
    redirect(res, 'https://example.com/', { 'Set-Cookie': ['a=1', 'b=2'] });
    expect(res.statusCode).toBe(302);
    expect(res.getHeader('location')).toBe('https://example.com/');
    expect(res.getHeader('cache-control')).toBe(NO_STORE);
    expect(res.getHeader('set-cookie')).toEqual(['a=1', 'b=2']);

    const res2 = createRes();
    setCookie(res2, 'a=1');
    setCookie(res2, 'b=2');
    expect(res2.getHeader('Set-Cookie')).toEqual(['a=1', 'b=2']);
  });

  it('derives the client IP for rate-limit buckets', () => {
    expect(clientIp(createReq({ headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' } }))).toBe('203.0.113.9');
    expect(clientIp(createReq({ headers: { 'x-real-ip': '198.51.100.4' } }))).toBe('198.51.100.4');
    expect(clientIp(createReq({ socket: { remoteAddress: '127.0.0.1' } }))).toBe('127.0.0.1');
    expect(clientIp(createReq())).toBe('unknown');
  });

  it('parses JSON bodies with size, type and shape limits', async () => {
    await expect(readJsonBody(createReq({ body: { a: 1 } }))).resolves.toEqual({ a: 1 });
    await expect(readJsonBody(createReq({ body: '{"a":2}' }))).resolves.toEqual({ a: 2 });
    await expect(readJsonBody(createReq({ body: Buffer.from('{"a":3}') }))).resolves.toEqual({ a: 3 });
    await expect(
      readJsonBody(createReq({ body: { a: 1 }, headers: { 'content-type': 'application/json; charset=utf-8' } })),
    ).resolves.toEqual({
      a: 1,
    });

    const ctx = { code: null };
    await readJsonBody(createReq({ body: { a: 1 }, headers: { 'content-type': 'text/plain' } })).catch((error) => {
      ctx.code = error.code;
      ctx.status = error.status;
    });
    expect(ctx).toMatchObject({ code: 'unsupported_media_type', status: 415 });

    await expect(readJsonBody(createReq({ body: 'not json' }))).rejects.toMatchObject({
      status: 400,
      code: 'bad_json',
    });
    await expect(readJsonBody(createReq({ body: '[1,2]' }))).rejects.toMatchObject({ status: 400, code: 'bad_json' });
    await expect(readJsonBody(createReq({ body: '   ' }))).rejects.toMatchObject({ status: 400, code: 'bad_request' });
    await expect(readJsonBody(createReq())).rejects.toMatchObject({ status: 400, code: 'bad_request' });
    await expect(
      readJsonBody(createReq({ body: { a: 1 }, headers: { 'content-length': String(MAX_BODY_BYTES + 1) } })),
    ).rejects.toMatchObject({
      status: 413,
      code: 'body_too_large',
    });
    await expect(
      readJsonBody(createReq({ body: JSON.stringify({ big: 'x'.repeat(MAX_BODY_BYTES) }) })),
    ).rejects.toMatchObject({
      status: 413,
      code: 'body_too_large',
    });

    async function* streamOf(...chunks) {
      for (const chunk of chunks) yield Buffer.from(chunk);
    }
    const streamReq = { headers: {}, body: undefined, [Symbol.asyncIterator]: () => streamOf('{"a":', '4}') };
    await expect(readJsonBody(streamReq)).resolves.toEqual({ a: 4 });

    const tooBigStream = {
      headers: {},
      body: undefined,
      [Symbol.asyncIterator]: () => streamOf('x'.repeat(MAX_BODY_BYTES + 1)),
    };
    await expect(readJsonBody(tooBigStream)).rejects.toMatchObject({ status: 413 });
  });

  it('HttpError carries a status, safe message and code', () => {
    const error = new HttpError(403, 'Nope', 'bad_thing');
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ status: 403, message: 'Nope', code: 'bad_thing', name: 'HttpError' });
  });
});
