/* SIDE B CLUB - build-time content and media sync (scripts/sync-media.mjs).
   Runs before `vite build` and `vite dev`. It reads the PUBLISHED content from
   Redis with a read-only token, validates it, downloads optimised renditions
   from Cloudinary for every admin-managed slot into public/media/managed/ and
   writes the two generated JSON files the site imports.

   The build must never fail because Redis or Cloudinary is down: any failure
   falls back PER SLOT to the committed seed asset with a loud warning. */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { ContentSchema, parseWith } from '../shared/schema.js';
import { SLOTS, SLOT_MAP, SLOT_KEYS, VIDEO_POSTER_SLOT } from '../src/config/slots.js';
import { redisFromEnv } from '../server/redis.js';
import { cloudinaryFromEnv, imageRenditionUrl, videoRenditionUrl, videoPosterUrl } from '../server/cloudinary.js';

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, 'public');
const MANAGED_DIR = path.join(PUBLIC_DIR, 'media', 'managed');
const SEED_CONTENT_FILE = path.join(ROOT, 'content', 'content.seed.json');
// The site fetches these two files at runtime, so they are written inside
// public/ and copied into dist/ verbatim (both are generated, never committed).
const GENERATED_CONTENT_FILE = path.join(PUBLIC_DIR, 'content', 'content.generated.json');
const GENERATED_MEDIA_FILE = path.join(ROOT, 'content', 'media.generated.json');
const PUBLIC_MANIFEST_FILE = path.join(PUBLIC_DIR, 'media', 'media-manifest.json');
const BUILD_CACHE_FILE = path.join(MANAGED_DIR, '.build-cache.json');
const PUBLISHED_KEY = 'sbc:published';

const log = (message) => console.log(`[sync-media] ${message}`);
const warn = (message) => console.warn(`\n[sync-media] WARNING: ${message}\n`);

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const fileHash = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);
const safeSlug = (key) => key.replace(/[^a-z0-9]+/g, '-');

/* ------------------------------------------------------------------ content */

/**
 * Read the published content document from Redis for the build.
 * Prefer the read-only token, but if it is missing/invalid and a separate
 * read-write token exists, fall back to that instead of silently building
 * seed content.
 * @param {Record<string, string | undefined>} env
 * @param {typeof fetch} [fetchImpl]
 */
export async function readPublished(env, fetchImpl = fetch) {
  const candidates = [];
  const readonly = redisFromEnv(env, { readonly: true, fetchImpl });
  if (readonly) candidates.push({ client: readonly, label: 'read-only token' });
  const readwrite = redisFromEnv(env, { readonly: false, fetchImpl });
  const readonlyToken = env.UPSTASH_REDIS_REST_READONLY_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (readwrite && env.UPSTASH_REDIS_REST_TOKEN !== readonlyToken) {
    candidates.push({ client: readwrite, label: 'read-write token' });
  }
  if (!candidates.length) {
    log('No Redis read token configured - using the committed seed content.');
    return null;
  }

  let raw = null;
  let failure = null;
  for (let index = 0; index < candidates.length; index += 1) {
    try {
      raw = await candidates[index].client.getJson(PUBLISHED_KEY);
      if (index > 0) {
        warn(
          `The ${candidates[0].label} failed (${failure?.message || 'unknown error'}); read the published content with the ${candidates[index].label} instead.`,
        );
      }
      failure = null;
      break;
    } catch (error) {
      failure = error;
    }
  }
  if (failure) {
    warn(`Redis unavailable (${failure.message}). Using the committed seed content.`);
    return null;
  }
  if (!raw) {
    log('Redis has no published content yet - using the committed seed content.');
    return null;
  }
  const result = parseWith(ContentSchema, raw);
  if (!result.ok) {
    warn(`Published content failed validation; using the seed content instead:\n  ${result.errors.join('\n  ')}`);
    return null;
  }
  log(`Published content v${result.data.version} loaded from Redis.`);
  return result.data;
}

/** Merge published products/slots over the seed, keeping only known product ids and slots. */
function mergeContent(seed, published) {
  if (!published) return seed;
  const seedIds = new Set(seed.products.map((product) => product.id));
  const publishedProducts = new Map(published.products.map((product) => [product.id, product]));
  const products = seed.products.map((fallback) => {
    const next = publishedProducts.get(fallback.id);
    return next ? { id: fallback.id, name: next.name, price: next.price } : fallback;
  });
  const unknownProducts = published.products.filter((product) => !seedIds.has(product.id));
  if (unknownProducts.length) {
    warn(`Ignoring ${unknownProducts.length} published product(s) that are not in the catalogue.`);
  }
  const slots = {};
  for (const key of SLOT_KEYS) slots[key] = published.slots[key] ?? seed.slots[key];
  const unknownSlots = Object.keys(published.slots).filter((key) => !SLOT_MAP[key]);
  if (unknownSlots.length) warn(`Ignoring ${unknownSlots.length} published slot(s) missing from the registry.`);
  return { version: published.version, updatedAt: published.updatedAt, products, slots };
}

/* -------------------------------------------------------------------- media */

/** Manifest entry for a committed seed asset (already optimised in public/media). */
function seedImageEntry(slot) {
  const absolute = path.join(PUBLIC_DIR, slot.seedPath);
  const ext = path.extname(slot.seedPath).toLowerCase();
  const base = slot.seedPath.slice(0, -ext.length);
  const sources = [];
  if (slot.seedPath.startsWith('media/photos/') && ['.jpg', '.jpeg', '.png'].includes(ext)) {
    for (const width of slot.widths) {
      const rel = `${base}-${width}.webp`;
      if (fs.existsSync(path.join(PUBLIC_DIR, rel))) sources.push({ w: width, webp: rel });
    }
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
    hash: fileHash(absolute),
  };
}

function seedVideoEntry(slot) {
  const entry = {
    kind: 'video',
    source: 'seed',
    src: slot.seedPath,
    width: slot.seedWidth,
    height: slot.seedHeight,
    hash: fileHash(path.join(PUBLIC_DIR, slot.seedPath)),
  };
  const posterSlot = VIDEO_POSTER_SLOT[slot.key];
  if (posterSlot) entry.posterSlot = posterSlot;
  return entry;
}

/** Download one URL to disk unless the build cache says this exact asset is already there. */
async function ensureDownloaded(url, destination, fetchImpl) {
  const response = await fetchImpl(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length) throw new Error(`Empty response for ${url}`);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, buffer);
}

/** Stable identity of one uploaded asset: changes whenever it is replaced. */
export function assetId(slotValue) {
  return `${slotValue.publicId}@${slotValue.version}`;
}

/** Short, filename-safe content hash so every upload gets its own URL. */
function assetHash(id) {
  return createHash('sha256').update(id).digest('hex').slice(0, 10);
}

/**
 * Content-addressed file names for one managed image slot/width. The hash is
 * derived from the Cloudinary public id + version, so replacing an image
 * produces new URLs and browsers/CDNs can never serve a stale cached file.
 * @param {{ key: string }} slot
 * @param {{ publicId: string, version: number }} slotValue
 * @param {number} width
 */
export function managedImagePaths(slot, slotValue, width) {
  const base = `media/managed/${safeSlug(slot.key)}-${width}-${assetHash(assetId(slotValue))}`;
  return { webp: `${base}.webp`, avif: `${base}.avif` };
}

/**
 * Content-addressed file names for one managed video slot (clip + poster).
 * @param {{ key: string }} slot
 * @param {{ publicId: string, version: number }} slotValue
 */
export function managedVideoPaths(slot, slotValue) {
  const base = `media/managed/${safeSlug(slot.key)}-${assetHash(assetId(slotValue))}`;
  return { mp4: `${base}.mp4`, poster: `${base}-poster.webp` };
}

async function managedImageEntry(slot, slotValue, cloud, fetchImpl, cache) {
  const cacheKey = slot.key;
  const id = assetId(slotValue);
  const sources = [];
  const allCached =
    cache[cacheKey] === id &&
    slot.widths.every((width) => fs.existsSync(path.join(PUBLIC_DIR, managedImagePaths(slot, slotValue, width).webp)));
  for (const width of slot.widths) {
    const webpRel = managedImagePaths(slot, slotValue, width).webp;
    const avifRel = managedImagePaths(slot, slotValue, width).avif;
    const source = { w: width, webp: webpRel };
    if (allCached || !slot.widths.length) {
      sources.push(source);
      continue;
    }
    await ensureDownloaded(
      imageRenditionUrl(cloud, slotValue.publicId, slotValue.version, width, 'webp'),
      path.join(PUBLIC_DIR, webpRel),
      fetchImpl,
    );
    try {
      await ensureDownloaded(
        imageRenditionUrl(cloud, slotValue.publicId, slotValue.version, width, 'avif'),
        path.join(PUBLIC_DIR, avifRel),
        fetchImpl,
      );
      source.avif = avifRel;
    } catch {
      /* AVIF is optional: WebP alone is a complete rendition set. */
    }
    sources.push(source);
  }
  cache[cacheKey] = id;
  const largest = sources[sources.length - 1];
  const ratio = slotValue.height / slotValue.width || 1;
  return {
    kind: 'image',
    source: 'managed',
    src: largest.webp,
    width: largest.w,
    height: Math.round(largest.w * ratio),
    sources,
    hash: id,
  };
}

async function managedVideoEntry(slot, slotValue, cloud, fetchImpl, cache) {
  const id = assetId(slotValue);
  const width = slot.renderWidth || slot.seedWidth;
  const mp4Rel = managedVideoPaths(slot, slotValue).mp4;
  const posterRel = managedVideoPaths(slot, slotValue).poster;
  if (cache[slot.key] !== id) {
    await ensureDownloaded(
      videoRenditionUrl(cloud, slotValue.publicId, slotValue.version, width),
      path.join(PUBLIC_DIR, mp4Rel),
      fetchImpl,
    );
    await ensureDownloaded(
      videoPosterUrl(cloud, slotValue.publicId, slotValue.version, width),
      path.join(PUBLIC_DIR, posterRel),
      fetchImpl,
    );
    cache[slot.key] = id;
  }
  const ratio = slotValue.height / slotValue.width || 16 / 9;
  return {
    kind: 'video',
    source: 'managed',
    src: mp4Rel,
    width,
    height: Math.round(width * ratio),
    poster: { src: posterRel, width, height: Math.round(width * ratio), sources: [{ w: width, webp: posterRel }] },
    hash: id,
  };
}

/** Manifest entry for one slot, falling back to the seed asset on any failure. */
async function resolveSlot(slot, slotValue, cloud, fetchImpl, cache) {
  if (!slotValue.publicId) {
    cache[slot.key] = 'seed';
    return slot.kind === 'video' ? seedVideoEntry(slot) : seedImageEntry(slot);
  }
  try {
    if (!cloud.configured) throw new Error('Cloudinary is not configured');
    return slot.kind === 'video'
      ? await managedVideoEntry(slot, slotValue, cloud, fetchImpl, cache)
      : await managedImageEntry(slot, slotValue, cloud, fetchImpl, cache);
  } catch (error) {
    warn(`Slot "${slot.key}" could not be synced from Cloudinary (${error.message}); using its committed seed asset.`);
    cache[slot.key] = 'seed';
    return slot.kind === 'video' ? seedVideoEntry(slot) : seedImageEntry(slot);
  }
}

/* --------------------------------------------------------------------- main */

/**
 * Run the sync.
 * @param {{ env?: Record<string,string|undefined>, fetchImpl?: typeof fetch }} [options]
 */
export async function syncMedia({ env = process.env, fetchImpl = fetch } = {}) {
  const seed = readJson(SEED_CONTENT_FILE);
  const seedResult = parseWith(ContentSchema, seed);
  if (!seedResult.ok) throw new Error(`content.seed.json is invalid:\n  ${seedResult.errors.join('\n  ')}`);

  const published = await readPublished(env, fetchImpl);
  const content = mergeContent(seedResult.data, published);
  const cloud = cloudinaryFromEnv(env);
  let cache = {};
  if (fs.existsSync(BUILD_CACHE_FILE)) {
    try {
      cache = readJson(BUILD_CACHE_FILE);
    } catch {
      cache = {};
    }
  }

  const slots = {};
  for (const slot of SLOTS) {
    slots[slot.key] = await resolveSlot(slot, content.slots[slot.key], cloud, fetchImpl, cache);
  }

  fs.mkdirSync(MANAGED_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(GENERATED_CONTENT_FILE), { recursive: true });
  fs.writeFileSync(BUILD_CACHE_FILE, JSON.stringify(cache, null, 2));
  fs.writeFileSync(GENERATED_CONTENT_FILE, JSON.stringify(content, null, 2) + '\n');
  const manifest = { generatedAt: new Date().toISOString(), slots };
  fs.writeFileSync(GENERATED_MEDIA_FILE, JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(PUBLIC_MANIFEST_FILE, JSON.stringify(manifest, null, 2) + '\n');

  const managed = Object.values(slots).filter((entry) => entry.source === 'managed').length;
  log(
    `content ${published ? 'published' : 'seed'} | ${SLOTS.length} slots (${managed} managed, ${SLOTS.length - managed} seed)`,
  );
  return { content, manifest };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const ensureOnly = process.argv.includes('--ensure');
  if (ensureOnly && fs.existsSync(GENERATED_CONTENT_FILE) && fs.existsSync(GENERATED_MEDIA_FILE)) {
    log('generated files already present (--ensure).');
  } else {
    await syncMedia();
  }
}
