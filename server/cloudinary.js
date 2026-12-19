/* SIDE B CLUB - Cloudinary helpers (server/cloudinary.js).
   Cloudinary is the upload library behind the admin only: the server signs
   uploads, re-reads every uploaded asset through the Admin API and builds the
   delivery URLs the build sync downloads. The API secret never leaves here. */

import { createHash, randomBytes } from 'node:crypto';

const API_BASE = 'https://api.cloudinary.com/v1_1';

/**
 * Read Cloudinary settings from the environment.
 * @param {Record<string, string | undefined>} env
 */
export function cloudinaryFromEnv(env) {
  const cloudName = String(env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = String(env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = String(env.CLOUDINARY_API_SECRET || '').trim();
  const configured = Boolean(cloudName && apiKey && apiSecret) && /^[a-z0-9-]{2,60}$/i.test(cloudName);
  return { cloudName, apiKey, apiSecret, configured };
}

/**
 * Cloudinary request signature: sha1 of the alphabetically sorted
 * "key=value" pairs joined by "&", followed by the API secret.
 * @param {Record<string, string | number>} params
 * @param {string} apiSecret
 */
export function signParams(params, apiSecret) {
  const toSign = Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== null && params[key] !== '')
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return createHash('sha1').update(`${toSign}${apiSecret}`).digest('hex');
}

/** Random, unguessable Cloudinary public id for one uploaded slot asset. */
export function newPublicId(slot, random = randomBytes) {
  const readable = slot.key.replace(/[^a-z0-9]+/g, '-');
  return `${slot.folder}/${readable}-${random(8).toString('hex')}`;
}

/**
 * Parameters for a signed direct upload. The browser receives only these;
 * folder, public id, formats and tags are all chosen by the server.
 * @param {{ cloud: ReturnType<typeof cloudinaryFromEnv>, slot: object, mime: string, timestamp: number, publicId: string }} input
 */
export function signedUpload({ cloud, slot, mime, timestamp, publicId }) {
  const resourceType = slot.kind === 'video' ? 'video' : 'image';
  const params = {
    allowed_formats: slot.kind === 'video' ? 'mp4,webm' : 'jpg,png,webp,avif',
    folder: slot.folder,
    public_id: publicId.slice(slot.folder.length + 1),
    tags: `slot:${slot.key},mime:${mime}`,
    timestamp,
  };
  return {
    cloudName: cloud.cloudName,
    apiKey: cloud.apiKey,
    uploadUrl: `${API_BASE}/${cloud.cloudName}/${resourceType}/upload`,
    resourceType,
    params: { ...params, signature: signParams(params, cloud.apiSecret) },
  };
}

/**
 * Re-read an uploaded asset from Cloudinary's Admin API so the server never
 * trusts what the browser reports about size, dimensions or format.
 * @param {{ cloud: ReturnType<typeof cloudinaryFromEnv>, publicId: string, resourceType: 'image'|'video', fetchImpl?: typeof fetch }} input
 */
export async function fetchAsset({ cloud, publicId, resourceType, fetchImpl = fetch }) {
  if (!cloud.configured) throw new Error('Cloudinary is not configured');
  const auth = Buffer.from(`${cloud.apiKey}:${cloud.apiSecret}`).toString('base64');
  const url = `${API_BASE}/${cloud.cloudName}/resources/${resourceType}/upload/${encodeURIComponent(publicId)}`;
  const response = await fetchImpl(url, { headers: { Authorization: `Basic ${auth}` } });
  if (!response.ok) throw new Error(`Cloudinary Admin API returned HTTP ${response.status}`);
  const asset = await response.json();
  if (!asset || typeof asset !== 'object') throw new Error('Cloudinary returned an unexpected payload');
  return {
    publicId: String(asset.public_id || ''),
    version: Number(asset.version) || 0,
    resourceType: String(asset.resource_type || resourceType),
    format: String(asset.format || '').toLowerCase(),
    bytes: Number(asset.bytes) || 0,
    width: Number(asset.width) || 0,
    height: Number(asset.height) || 0,
    // Fixed folder mode returns "folder"; dynamic folder mode (the default for
    // new Cloudinary accounts) returns "asset_folder" instead.
    folder: String(asset.folder || ''),
    assetFolder: String(asset.asset_folder || ''),
    tags: Array.isArray(asset.tags) ? asset.tags.map(String) : [],
  };
}

/**
 * Permanently delete one uploaded asset from Cloudinary (all its derived
 * renditions too, and purge cached CDN copies with invalidate=true).
 * Idempotent: an asset that is already gone counts as deleted, so retries are
 * safe. Throws only when Cloudinary rejects the request or is unreachable.
 * @param {{ cloud: ReturnType<typeof cloudinaryFromEnv>, publicId: string, resourceType?: 'image'|'video', fetchImpl?: typeof fetch }} input
 */
export async function destroyAsset({ cloud, publicId, resourceType = 'image', fetchImpl = fetch }) {
  if (!cloud?.configured) throw new Error('Cloudinary is not configured');
  if (!publicId) return { result: 'not found' };
  const auth = Buffer.from(`${cloud.apiKey}:${cloud.apiSecret}`).toString('base64');
  const type = resourceType === 'video' ? 'video' : 'image';
  const params = new URLSearchParams({ public_id: publicId, invalidate: 'true' });
  const url = `${API_BASE}/${cloud.cloudName}/resources/${type}/upload?${params.toString()}`;
  const response = await fetchImpl(url, { method: 'DELETE', headers: { Authorization: `Basic ${auth}` } });
  const payload = await response.json().catch(() => null);
  if (response.status === 404 || payload?.result === 'not found') return { result: 'not found' };
  if (!response.ok) throw new Error(`Cloudinary destroy failed with HTTP ${response.status}`);
  if (payload?.result && payload.result !== 'ok') throw new Error(`Cloudinary destroy failed: ${payload.result}`);
  return { result: payload?.result || 'ok' };
}

/**
 * List every asset stored under one folder prefix (image or video), paging
 * through Cloudinary's Admin API. Used to find leftover uploads that no
 * document references any more. Throws when Cloudinary rejects the request.
 * @param {{ cloud: ReturnType<typeof cloudinaryFromEnv>, resourceType?: 'image'|'video', prefix: string, fetchImpl?: typeof fetch }} input
 * @returns {Promise<Array<{ publicId: string, createdAt: string }>>}
 */
export async function listAssets({ cloud, resourceType = 'image', prefix, fetchImpl = fetch }) {
  if (!cloud?.configured) throw new Error('Cloudinary is not configured');
  const auth = Buffer.from(`${cloud.apiKey}:${cloud.apiSecret}`).toString('base64');
  const type = resourceType === 'video' ? 'video' : 'image';
  const assets = [];
  let cursor = '';
  for (let page = 0; page < 20; page += 1) {
    const params = new URLSearchParams({ prefix, max_results: '500' });
    if (cursor) params.set('next_cursor', cursor);
    const url = `${API_BASE}/${cloud.cloudName}/resources/${type}/upload?${params.toString()}`;
    const response = await fetchImpl(url, { headers: { Authorization: `Basic ${auth}` } });
    if (!response.ok) throw new Error(`Cloudinary list failed with HTTP ${response.status}`);
    const payload = await response.json().catch(() => null);
    if (!payload || !Array.isArray(payload.resources)) throw new Error('Cloudinary returned an unexpected payload');
    for (const asset of payload.resources) {
      if (asset && typeof asset.public_id === 'string') {
        assets.push({ publicId: asset.public_id, createdAt: String(asset.created_at || '') });
      }
    }
    cursor = typeof payload.next_cursor === 'string' ? payload.next_cursor : '';
    if (!cursor) break;
  }
  return assets;
}

/* Delivery URLs use the public CDN host (res.cloudinary.com); the Admin API
   host (api.cloudinary.com) is only used for signed uploads, verification and
   deleting replaced uploads. The build sync downloads these renditions
   server-side. */
const DELIVERY_BASE = 'https://res.cloudinary.com';

/** Delivery URL for one image rendition (the build downloads these). */
export function imageRenditionUrl(cloud, publicId, version, width, format) {
  const transform = `c_limit,w_${width},q_auto,f_${format},fl_strip_profile`;
  return `${DELIVERY_BASE}/${cloud.cloudName}/image/upload/${transform}/v${version}/${publicId}.${format}`;
}

/** Delivery URL for the compressed H.264 MP4 rendition of a slot video. */
export function videoRenditionUrl(cloud, publicId, version, width) {
  const transform = `c_limit,w_${width},q_auto:eco,vc_h264,f_mp4`;
  return `${DELIVERY_BASE}/${cloud.cloudName}/video/upload/${transform}/v${version}/${publicId}.mp4`;
}

/** Delivery URL for a poster frame (first frame) of a managed video slot. */
export function videoPosterUrl(cloud, publicId, version, width) {
  const transform = `c_limit,w_${width},q_auto,f_webp,so_0`;
  return `${DELIVERY_BASE}/${cloud.cloudName}/video/upload/${transform}/v${version}/${publicId}.webp`;
}

/** Bounded rendition width for the admin's draft previews. */
export const PREVIEW_WIDTH = 640;

/**
 * Preview URL for a draft slot asset, built only from server-verified draft
 * metadata (never from a browser-supplied URL). Images use a bounded WebP
 * rendition; videos use their first-frame poster. The Cloudinary API secret
 * is never part of the delivery URL. Returns null for seed slots or when
 * Cloudinary is not configured.
 * @param {{ cloud: ReturnType<typeof cloudinaryFromEnv>, slot: object, value: object | null | undefined }} input
 */
export function draftPreview({ cloud, slot, value }) {
  if (!cloud?.configured || !cloud.cloudName || !value?.publicId) return null;
  if (!slot?.folder || typeof value.publicId !== 'string' || !value.publicId.startsWith(`${slot.folder}/`)) return null;
  const version = Math.max(1, Number(value.version) || 1);
  const src =
    slot.kind === 'video'
      ? videoPosterUrl(cloud, value.publicId, version, PREVIEW_WIDTH)
      : imageRenditionUrl(cloud, value.publicId, version, PREVIEW_WIDTH, 'webp');
  return { slot: slot.key, kind: slot.kind, src };
}
