/* SIDE B CLUB - live content and media manifest for the public site
   (server/live-content.js).

   The public site fetches /api/public at runtime, so a publish made in the
   admin is visible immediately on the next page load - there is no rebuild or
   deploy wait. Redis holds the published content document; Cloudinary delivery
   URLs are built directly from the verified public id + version, so a replaced
   upload always gets a brand-new URL and the site never references a hashed
   file that a later deployment could remove. The build-time sync still writes
   static fallback files, but the live path does not depend on them. */

import { PUBLISHED_KEY, normaliseContent, seedContent } from './content-store.js';
import { redisFromEnv } from './redis.js';
import { cloudinaryFromEnv, imageRenditionUrl, videoPosterUrl, videoRenditionUrl } from './cloudinary.js';
import { SLOTS, VIDEO_POSTER_SLOT } from '../src/config/slots.js';

export class LiveContentUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LiveContentUnavailableError';
  }
}

/**
 * Read the published content document for the public site. Tries the
 * read-only token first and falls back to the read-write token if the
 * read-only one is missing or rejected. Redis holds no published document yet
 * is not an error: the committed seed content is served. Throws when Redis is
 * not configured or unreachable, so the site can keep using its static
 * fallback instead of showing the wrong (seed) catalogue.
 * @param {Record<string, string | undefined>} env
 * @param {typeof fetch} [fetchImpl]
 */
export async function readLiveContent(env, fetchImpl = fetch) {
  const candidates = [];
  const readonly = redisFromEnv(env, { readonly: true, fetchImpl });
  if (readonly) candidates.push(readonly);
  const readwrite = redisFromEnv(env, { readonly: false, fetchImpl });
  const readonlyToken = env.UPSTASH_REDIS_REST_READONLY_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (readwrite && env.UPSTASH_REDIS_REST_TOKEN !== readonlyToken) candidates.push(readwrite);
  if (!candidates.length) throw new LiveContentUnavailableError('Redis is not configured');

  let raw = null;
  let failure = null;
  for (const client of candidates) {
    try {
      raw = await client.getJson(PUBLISHED_KEY);
      failure = null;
      break;
    } catch (error) {
      failure = error;
    }
  }
  if (failure) throw new LiveContentUnavailableError(`Redis unavailable: ${failure.message}`);
  return normaliseContent(raw) ?? seedContent();
}

/** Deterministic manifest entry for a committed seed image (no filesystem read). */
function seedImageEntry(slot) {
  const dot = slot.seedPath.lastIndexOf('.');
  const ext = dot === -1 ? '' : slot.seedPath.slice(dot).toLowerCase();
  const base = dot === -1 ? slot.seedPath : slot.seedPath.slice(0, dot);
  const sources = [];
  // Committed photo seeds carry -480 / -800 / -1200 WebP renditions.
  if (slot.seedPath.startsWith('media/photos/') && ['.jpg', '.jpeg', '.png'].includes(ext)) {
    for (const width of slot.widths) sources.push({ w: width, webp: `${base}-${width}.webp` });
  }
  if (!sources.length) sources.push({ w: slot.seedWidth, webp: slot.seedPath });
  const largest = sources[sources.length - 1];
  return {
    kind: 'image',
    source: 'seed',
    src: largest.webp,
    width: largest.w,
    height: Math.round((largest.w * slot.seedHeight) / slot.seedWidth),
    sources,
  };
}

/** Manifest entry for a committed seed video. */
function seedVideoEntry(slot) {
  const entry = {
    kind: 'video',
    source: 'seed',
    src: slot.seedPath,
    width: slot.seedWidth,
    height: slot.seedHeight,
  };
  const posterSlot = VIDEO_POSTER_SLOT[slot.key];
  if (posterSlot) entry.posterSlot = posterSlot;
  return entry;
}

/** Manifest entry for an admin-managed image, served directly from Cloudinary. */
function managedImageEntry(slot, value, cloud) {
  const version = Math.max(1, Number(value.version) || 1);
  const widths = slot.widths.length ? slot.widths : [slot.seedWidth];
  const sources = widths.map((width) => ({
    w: width,
    webp: imageRenditionUrl(cloud, value.publicId, version, width, 'webp'),
    avif: imageRenditionUrl(cloud, value.publicId, version, width, 'avif'),
  }));
  const largest = sources[sources.length - 1];
  const ratio = value.width > 0 && value.height > 0 ? value.height / value.width : slot.seedHeight / slot.seedWidth;
  return {
    kind: 'image',
    source: 'managed',
    src: largest.webp,
    width: largest.w,
    height: Math.round(largest.w * ratio),
    sources,
    hash: `${value.publicId}@${version}`,
  };
}

/** Manifest entry for an admin-managed video, served directly from Cloudinary. */
function managedVideoEntry(slot, value, cloud) {
  const version = Math.max(1, Number(value.version) || 1);
  const width = slot.renderWidth || slot.seedWidth;
  const ratio =
    value.width > 0 && value.height > 0 ? value.height / value.width : slot.seedHeight / slot.seedWidth || 16 / 9;
  const height = Math.round(width * ratio);
  const mp4 = videoRenditionUrl(cloud, value.publicId, version, width);
  const poster = videoPosterUrl(cloud, value.publicId, version, width);
  return {
    kind: 'video',
    source: 'managed',
    src: mp4,
    width,
    height,
    poster: { src: poster, width, height, sources: [{ w: width, webp: poster }] },
    hash: `${value.publicId}@${version}`,
  };
}

/**
 * Build the public media manifest for a content document. Managed slots point
 * straight at Cloudinary (new URL on every replacement); seed slots use the
 * committed files. If Cloudinary is not configured, managed slots fall back to
 * their seed asset rather than producing broken URLs.
 * @param {ReturnType<typeof seedContent>} content
 * @param {{ configured?: boolean, cloudName?: string }} [cloud]
 */
export function buildLiveManifest(content, cloud = cloudinaryFromEnv({})) {
  const canDeliver = Boolean(cloud?.configured && cloud.cloudName);
  const slots = {};
  for (const slot of SLOTS) {
    const value = content.slots[slot.key];
    if (value?.publicId && canDeliver) {
      slots[slot.key] =
        slot.kind === 'video' ? managedVideoEntry(slot, value, cloud) : managedImageEntry(slot, value, cloud);
    } else {
      slots[slot.key] = slot.kind === 'video' ? seedVideoEntry(slot) : seedImageEntry(slot);
    }
  }
  return { generatedAt: new Date().toISOString(), slots };
}

/**
 * Everything the public page needs in one response: published content plus the
 * media manifest built for it.
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, cloud?: object }} [options]
 */
export async function buildLivePayload({ env = process.env, fetchImpl = fetch, cloud } = {}) {
  const content = await readLiveContent(env, fetchImpl);
  const delivery = cloud || cloudinaryFromEnv(env);
  return { content, manifest: buildLiveManifest(content, delivery) };
}
