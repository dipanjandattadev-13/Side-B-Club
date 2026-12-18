/* Shared fakes for the Vitest suites: an in-memory Redis, a minimal
   Node-style req/res pair and a seeded admin session. No network, no real
   credentials. */

const OWNER_ID = '123456';
export const SESSION_ID = 'b'.repeat(64);
export const CSRF = 'a'.repeat(64);

export function baseEnv(overrides = {}) {
  return {
    ADMIN_ENABLED: 'true',
    PUBLIC_ORIGIN: 'https://club.test',
    UPSTASH_REDIS_REST_URL: 'https://redis.test',
    UPSTASH_REDIS_REST_TOKEN: 'test-token',
    GITHUB_CLIENT_ID: 'client-id',
    GITHUB_CLIENT_SECRET: 'client-secret',
    GITHUB_OWNER_ID: OWNER_ID,
    GITHUB_REDIRECT_URI: 'https://club.test/api/admin/callback',
    CLOUDINARY_CLOUD_NAME: 'demo-cloud',
    CLOUDINARY_API_KEY: 'test-key',
    CLOUDINARY_API_SECRET: 'test-secret',
    ...overrides,
  };
}

export function fakeCloud(overrides = {}) {
  return {
    cloudName: 'demo-cloud',
    apiKey: 'test-key',
    apiSecret: 'test-secret',
    configured: true,
    ...overrides,
  };
}

/** In-memory stand-in for server/redis.js (same command/getJson/setJson surface). */
export function createFakeRedis(initial = {}) {
  const store = new Map();
  for (const [key, value] of Object.entries(initial)) {
    store.set(key, typeof value === 'string' ? value : JSON.stringify(value));
  }
  const calls = [];
  const ttls = new Map();

  async function command(...args) {
    const [rawCmd, key, ...rest] = args.map(String);
    const cmd = rawCmd.toUpperCase();
    calls.push([cmd, key, ...rest]);
    switch (cmd) {
      case 'GET':
        return store.has(key) ? store.get(key) : null;
      case 'SET':
        store.set(key, rest[0]);
        return 'OK';
      case 'DEL':
        return store.delete(key) ? 1 : 0;
      case 'INCR': {
        const next = Number(store.get(key) || 0) + 1;
        store.set(key, String(next));
        return next;
      }
      case 'EXPIRE':
        ttls.set(key, Number(rest[0]));
        return 1;
      case 'PING':
        return 'PONG';
      default:
        throw new Error(`Unsupported fake Redis command: ${cmd}`);
    }
  }

  return {
    store,
    calls,
    ttls,
    command,
    async getJson(key) {
      const raw = await command('GET', key);
      if (raw == null) return null;
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    },
    async setJson(key, value) {
      return command('SET', key, JSON.stringify(value));
    },
  };
}

export function createReq({ method = 'GET', headers = {}, body, query = {}, socket } = {}) {
  const lower = {};
  for (const [name, value] of Object.entries(headers)) lower[name.toLowerCase()] = value;
  return { method, headers: lower, body, query, socket };
}

export function createRes() {
  const headers = new Map();
  return {
    statusCode: 200,
    body: '',
    headers,
    setHeader(name, value) {
      headers.set(name.toLowerCase(), { name, value });
    },
    getHeader(name) {
      return headers.get(String(name).toLowerCase())?.value;
    },
    end(chunk = '') {
      this.body += chunk == null ? '' : String(chunk);
    },
    json() {
      return JSON.parse(this.body);
    },
  };
}

export async function seedSession(redis, { id = SESSION_ID, now = Date.now(), ...overrides } = {}) {
  const data = {
    userId: OWNER_ID,
    login: 'datta',
    loginAt: now - 60_000,
    lastSeenAt: now - 1_000,
    csrf: CSRF,
    ...overrides,
  };
  await redis.command('SET', `sbc:session:${id}`, JSON.stringify(data));
  return { id, ...data };
}

export function cookieFor(id = SESSION_ID) {
  return `sbc_session=${id}`;
}

export function mutationHeaders(overrides = {}) {
  return {
    origin: 'https://club.test',
    'sec-fetch-site': 'same-origin',
    'x-sbc-csrf': CSRF,
    'content-type': 'application/json',
    cookie: cookieFor(),
    ...overrides,
  };
}

/** Run a route and decode its JSON body. */
export async function invoke(route, req, deps = {}) {
  const res = createRes();
  await route(req, res, deps);
  let body = null;
  if (res.body) {
    try {
      body = res.json();
    } catch {
      body = res.body;
    }
  }
  return { status: res.statusCode, headers: res.headers, body, res };
}

/** A fetchImpl that returns a Cloudinary Admin API asset payload. */
export function cloudAssetFetch(asset) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return { ok: true, status: 200, json: async () => asset };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}
