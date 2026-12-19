/* GET /api/public - live published content and media manifest for the site.
   Public, read-only and never cached: every page load sees the latest publish
   straight from Redis + Cloudinary. The site falls back to its build-time
   files if this endpoint is unavailable (local preview, Redis outage). */

import { sendJson } from '../server/http.js';
import { buildLivePayload } from '../server/live-content.js';

const NO_CACHE = {
  'Vercel-CDN-Cache-Control': 'no-store',
  'CDN-Cache-Control': 'no-store',
};

/**
 * @param {object} req
 * @param {object} res
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, cloud?: object }} [deps]
 */
export async function handlePublic(req, res, deps = {}) {
  const method = String(req?.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendJson(res, 405, { error: 'Method not allowed', code: 'method_not_allowed' }, NO_CACHE);
    return;
  }
  try {
    const payload = await buildLivePayload({
      env: deps.env || process.env,
      fetchImpl: deps.fetchImpl || fetch,
      cloud: deps.cloud,
    });
    sendJson(res, 200, payload, NO_CACHE);
  } catch (error) {
    console.error('[public api] live content unavailable:', error?.message || error);
    sendJson(res, 503, { error: 'Live content is temporarily unavailable', code: 'unavailable' }, NO_CACHE);
  }
}

export default async function publicHandler(req, res) {
  return handlePublic(req, res, {});
}
