/* SIDE B CLUB - Upstash Redis REST client (server/redis.js).
   Tiny fetch wrapper around the Upstash REST API (no SDK dependency).
   The build uses a READ-ONLY token; the admin API uses a read-write token. */

/**
 * Create a Redis command client.
 * @param {{ url: string, token: string, fetchImpl?: typeof fetch }} options
 */
export function createRedis({ url, token, fetchImpl = fetch }) {
  const base = String(url || '').replace(/\/+$/, '');
  if (!base || !token) throw new Error('Redis is not configured (url + token required)');

  async function pipeline(commands) {
    const response = await fetchImpl(`${base}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(commands),
    });
    if (!response.ok) throw new Error(`Redis pipeline failed with HTTP ${response.status}`);
    const payload = await response.json();
    if (!Array.isArray(payload)) throw new Error('Redis returned an unexpected payload');
    return payload.map((item) => {
      if (item && item.error) throw new Error(`Redis command error: ${item.error}`);
      return item ? item.result : null;
    });
  }

  /** Run a single command, e.g. command('GET', 'key'). */
  async function command(...args) {
    const [result] = await pipeline([[String(args[0]).toUpperCase(), ...args.slice(1)]]);
    return result;
  }

  return {
    command,
    pipeline,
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
    /** Read JSON from `key` in a read-only client; never throws on missing data. */
    async ping() {
      return command('PING');
    },
  };
}

/**
 * Build a Redis client from environment variables.
 * @param {Record<string, string | undefined>} env
 * @param {{ readonly?: boolean, fetchImpl?: typeof fetch }} [options] readonly picks the build token
 */
export function redisFromEnv(env, { readonly = false, fetchImpl = fetch } = {}) {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = readonly
    ? env.UPSTASH_REDIS_REST_READONLY_TOKEN || env.UPSTASH_REDIS_REST_TOKEN
    : env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return createRedis({ url, token, fetchImpl });
}
