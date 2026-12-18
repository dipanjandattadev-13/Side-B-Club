/* SIDE B CLUB - small HTTP helpers for the admin API (server/http.js).
   Every API response is JSON, uncached and nosniff; errors are HttpError
   instances whose message is safe to show (never a stack trace or secret). */

export const NO_STORE = 'no-store, max-age=0';

export class HttpError extends Error {
  /**
   * @param {number} status
   * @param {string} message safe, user-facing message
   * @param {string} [code] machine-readable error code
   */
  constructor(status, message, code = 'error') {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

/** Read a request header (case-insensitive, first value when repeated). */
export function getHeader(req, name) {
  const headers = req?.headers || {};
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) {
      const value = headers[key];
      return Array.isArray(value) ? value.join(', ') : String(value ?? '');
    }
  }
  return '';
}

export function sendJson(res, status, body, headers = {}) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', NO_STORE);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) res.setHeader(name, value);
  }
  res.statusCode = status;
  res.end(body === undefined ? '' : JSON.stringify(body));
}

export function redirect(res, location, headers = {}) {
  res.setHeader('Cache-Control', NO_STORE);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) res.setHeader(name, value);
  }
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.end();
}

export function setCookie(res, cookie) {
  const existing = typeof res.getHeader === 'function' ? res.getHeader('Set-Cookie') : undefined;
  const list = existing ? (Array.isArray(existing) ? existing : [String(existing)]) : [];
  list.push(cookie);
  res.setHeader('Set-Cookie', list);
}

/** Client IP used only as a rate-limit bucket key (never logged). */
export function clientIp(req) {
  const forwarded = getHeader(req, 'x-forwarded-for').split(',')[0].trim();
  if (forwarded) return forwarded;
  const real = getHeader(req, 'x-real-ip').trim();
  if (real) return real;
  const remote = req?.socket?.remoteAddress || '';
  return remote || 'unknown';
}

export const MAX_BODY_BYTES = 100 * 1024;

/**
 * Parse a JSON request body with a hard 100 KB limit. Accepts either a
 * pre-parsed body (Vercel / tests) or a readable stream (plain Node).
 * @param {object} req
 * @param {number} [limit]
 */
export async function readJsonBody(req, limit = MAX_BODY_BYTES) {
  const declared = Number(getHeader(req, 'content-length'));
  if (Number.isFinite(declared) && declared > limit) {
    throw new HttpError(413, 'Request body is too large', 'body_too_large');
  }
  const type = getHeader(req, 'content-type').toLowerCase();
  if (type && !type.startsWith('application/json')) {
    throw new HttpError(415, 'Expected application/json', 'unsupported_media_type');
  }

  let raw;
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') raw = req.body;
    else if (Buffer.isBuffer(req.body)) raw = req.body.toString('utf8');
    else {
      // Already parsed by the platform: re-measure so the limit still holds.
      raw = JSON.stringify(req.body);
    }
  } else if (req && typeof req[Symbol.asyncIterator] === 'function') {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > limit) throw new HttpError(413, 'Request body is too large', 'body_too_large');
      chunks.push(buffer);
    }
    raw = Buffer.concat(chunks).toString('utf8');
  } else {
    throw new HttpError(400, 'Missing request body', 'bad_request');
  }

  if (Buffer.byteLength(raw) > limit) throw new HttpError(413, 'Request body is too large', 'body_too_large');
  if (!raw.trim()) throw new HttpError(400, 'Missing request body', 'bad_request');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Request body is not valid JSON', 'bad_json');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'Request body must be a JSON object', 'bad_json');
  }
  return parsed;
}
