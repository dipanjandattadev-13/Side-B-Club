import { describe, it, expect } from 'vitest';
import seed from '../../content/content.seed.json' with { type: 'json' };
import { SLOT_MAP } from '../../src/config/slots.js';
import { PUBLISHED_KEY, seedContent } from '../../server/content-store.js';
import { buildLiveManifest, buildLivePayload, readLiveContent } from '../../server/live-content.js';
import { handlePublic } from '../../api/public.js';
import { baseEnv, createReq, fakeCloud, invoke } from './helpers.js';

const SLOT_KEY = 'duo.left.photo';
const SLOT = SLOT_MAP[SLOT_KEY];
const PUBLIC_ID = `${SLOT.folder}/duo-left-photo-abcd1234`;

function publishedDoc(overrides = {}) {
  const doc = structuredClone(seed);
  doc.version = 9;
  doc.updatedAt = '2026-12-19T12:00:00.000Z';
  doc.products[0] = { ...doc.products[0], name: 'Fresh Graphic Tee', price: 24.5 };
  doc.slots[SLOT_KEY] = {
    publicId: PUBLIC_ID,
    version: 7,
    resourceType: 'image',
    format: 'webp',
    bytes: 300_000,
    width: 1600,
    height: 1066,
    credit: 'Owner-supplied / AI-generated media (admin-managed)',
  };
  return Object.assign(doc, overrides);
}

/** Fake Upstash REST endpoint: returns the stored string for GET. */
function redisFetch(store, { rejectTokens = [] } = {}) {
  const calls = [];
  const fn = async (url, init) => {
    const token = String(init?.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
    calls.push({ url: String(url), token });
    if (rejectTokens.includes(token)) {
      return { ok: false, status: 401, json: async () => ({}) };
    }
    const commands = JSON.parse(init.body);
    const results = commands.map(([cmd, key]) => ({
      result: String(cmd).toUpperCase() === 'GET' ? (store[key] ?? null) : null,
    }));
    return { ok: true, status: 200, json: async () => results };
  };
  fn.calls = calls;
  return fn;
}

describe('live content for the public site (Redis + Cloudinary)', () => {
  it('reads the published document from Redis, preferring the read-only token', async () => {
    const doc = publishedDoc();
    const fetchImpl = redisFetch({ [PUBLISHED_KEY]: JSON.stringify(doc) });
    const env = baseEnv({
      UPSTASH_REDIS_REST_READONLY_TOKEN: 'ro-token',
      UPSTASH_REDIS_REST_TOKEN: 'rw-token',
    });
    const content = await readLiveContent(env, fetchImpl);
    expect(content.version).toBe(9);
    expect(content.products[0]).toEqual({ id: 'graphic-tee', name: 'Fresh Graphic Tee', price: 24.5 });
    expect(content.slots[SLOT_KEY].publicId).toBe(PUBLIC_ID);
    expect(fetchImpl.calls).toHaveLength(1);
    expect(fetchImpl.calls[0].token).toBe('ro-token');
  });

  it('falls back to the read-write token when the read-only token is rejected', async () => {
    const doc = publishedDoc();
    const fetchImpl = redisFetch({ [PUBLISHED_KEY]: JSON.stringify(doc) }, { rejectTokens: ['bad-ro-token'] });
    const env = baseEnv({
      UPSTASH_REDIS_REST_READONLY_TOKEN: 'bad-ro-token',
      UPSTASH_REDIS_REST_TOKEN: 'rw-token',
    });
    const content = await readLiveContent(env, fetchImpl);
    expect(content.version).toBe(9);
    expect(fetchImpl.calls.map((call) => call.token)).toEqual(['bad-ro-token', 'rw-token']);
  });

  it('serves the committed seed content when Redis has no published document yet', async () => {
    const fetchImpl = redisFetch({});
    const content = await readLiveContent(baseEnv(), fetchImpl);
    expect(content.version).toBe(seedContent().version);
  });

  it('throws when Redis is not configured or unreachable, so the site can use its static fallback', async () => {
    await expect(readLiveContent({}, redisFetch({}))).rejects.toThrow(/not configured/i);
    const failing = async () => {
      throw new Error('network down');
    };
    await expect(readLiveContent(baseEnv(), failing)).rejects.toThrow(/unavailable/i);
  });

  it('builds the seed manifest deterministically without touching the filesystem', () => {
    const manifest = buildLiveManifest(seedContent(), fakeCloud());
    const duo = manifest.slots[SLOT_KEY];
    expect(duo).toEqual({
      kind: 'image',
      source: 'seed',
      src: 'media/photos/skate-pink-1200.webp',
      width: 1200,
      height: 800,
      sources: [
        { w: 480, webp: 'media/photos/skate-pink-480.webp' },
        { w: 800, webp: 'media/photos/skate-pink-800.webp' },
        { w: 1200, webp: 'media/photos/skate-pink-1200.webp' },
      ],
    });
    expect(manifest.slots['hero.video.desktop']).toMatchObject({
      kind: 'video',
      source: 'seed',
      src: 'media/videos/hero-desktop.mp4',
      posterSlot: 'hero.poster.desktop',
    });
    expect(manifest.slots['site.og']).toMatchObject({
      kind: 'image',
      src: 'media/share/og-cover.jpg',
      sources: [{ w: 1200, webp: 'media/share/og-cover.jpg' }],
    });
    expect(Object.keys(manifest.slots)).toHaveLength(31);
  });

  it('points managed images straight at versioned Cloudinary URLs for every width', () => {
    const content = seedContent();
    content.slots[SLOT_KEY] = publishedDoc().slots[SLOT_KEY];
    const manifest = buildLiveManifest(content, fakeCloud());
    const entry = manifest.slots[SLOT_KEY];
    expect(entry.source).toBe('managed');
    expect(entry.kind).toBe('image');
    expect(entry.src).toBe(
      `https://res.cloudinary.com/demo-cloud/image/upload/c_limit,w_1200,q_auto,f_webp,fl_strip_profile/v7/${PUBLIC_ID}.webp`,
    );
    expect(entry.width).toBe(1200);
    expect(entry.height).toBe(800);
    expect(entry.sources.map((source) => source.w)).toEqual([480, 800, 1200]);
    for (const source of entry.sources) {
      expect(source.webp).toBe(
        `https://res.cloudinary.com/demo-cloud/image/upload/c_limit,w_${source.w},q_auto,f_webp,fl_strip_profile/v7/${PUBLIC_ID}.webp`,
      );
      expect(source.avif).toBe(
        `https://res.cloudinary.com/demo-cloud/image/upload/c_limit,w_${source.w},q_auto,f_avif,fl_strip_profile/v7/${PUBLIC_ID}.avif`,
      );
    }
    // Replacing the upload (new publicId or version) produces a different URL.
    content.slots[SLOT_KEY] = { ...content.slots[SLOT_KEY], version: 8 };
    const replaced = buildLiveManifest(content, fakeCloud()).slots[SLOT_KEY];
    expect(replaced.src).not.toBe(entry.src);
    expect(replaced.src).toContain('/v8/');
  });

  it('points managed videos at versioned Cloudinary mp4 + poster URLs', () => {
    const content = seedContent();
    const key = 'hero.video.desktop';
    const slot = SLOT_MAP[key];
    const publicId = `${slot.folder}/hero-video-desktop-abcd1234`;
    content.slots[key] = {
      publicId,
      version: 4,
      resourceType: 'video',
      format: 'mp4',
      bytes: 2_000_000,
      width: 1920,
      height: 1080,
      credit: 'Owner-supplied / AI-generated media (admin-managed)',
    };
    const entry = buildLiveManifest(content, fakeCloud()).slots[key];
    expect(entry).toMatchObject({
      kind: 'video',
      source: 'managed',
      width: 1280,
      height: 720,
      src: `https://res.cloudinary.com/demo-cloud/video/upload/c_limit,w_1280,q_auto:eco,vc_h264,f_mp4/v4/${publicId}.mp4`,
      poster: {
        src: `https://res.cloudinary.com/demo-cloud/video/upload/c_limit,w_1280,q_auto,f_webp,so_0/v4/${publicId}.webp`,
        width: 1280,
        height: 720,
      },
    });
  });

  it('falls back to seed entries for managed slots when Cloudinary is not configured', () => {
    const content = seedContent();
    content.slots[SLOT_KEY] = publishedDoc().slots[SLOT_KEY];
    const manifest = buildLiveManifest(content, fakeCloud({ configured: false }));
    expect(manifest.slots[SLOT_KEY].source).toBe('seed');
    expect(manifest.slots[SLOT_KEY].src).toBe('media/photos/skate-pink-1200.webp');
  });

  it('buildLivePayload returns the published content and its manifest together', async () => {
    const fetchImpl = redisFetch({ [PUBLISHED_KEY]: JSON.stringify(publishedDoc()) });
    const payload = await buildLivePayload({ env: baseEnv(), fetchImpl, cloud: fakeCloud() });
    expect(payload.content.version).toBe(9);
    expect(payload.content.slots[SLOT_KEY].publicId).toBe(PUBLIC_ID);
    expect(payload.manifest.slots[SLOT_KEY].source).toBe('managed');
  });
});

describe('GET /api/public', () => {
  it('returns uncached live content and manifest', async () => {
    const fetchImpl = redisFetch({ [PUBLISHED_KEY]: JSON.stringify(publishedDoc()) });
    const { status, body, res } = await invoke(handlePublic, createReq(), {
      env: baseEnv(),
      fetchImpl,
      cloud: fakeCloud(),
    });
    expect(status).toBe(200);
    expect(body.content.version).toBe(9);
    expect(body.content.products[0].price).toBe(24.5);
    expect(body.manifest.slots[SLOT_KEY].src).toContain('https://res.cloudinary.com/demo-cloud/');
    expect(res.getHeader('cache-control')).toBe('no-store, max-age=0');
    expect(res.getHeader('vercel-cdn-cache-control')).toBe('no-store');
    expect(res.getHeader('content-type')).toBe('application/json; charset=utf-8');
  });

  it('returns 503 when live data is unavailable and 405 for non-GET methods', async () => {
    const failing = async () => {
      throw new Error('offline');
    };
    const unavailable = await invoke(handlePublic, createReq(), { env: baseEnv(), fetchImpl: failing });
    expect(unavailable.status).toBe(503);
    expect(unavailable.body.code).toBe('unavailable');
    expect(unavailable.res.getHeader('cache-control')).toBe('no-store, max-age=0');

    const wrongMethod = await invoke(handlePublic, createReq({ method: 'POST' }), { env: baseEnv() });
    expect(wrongMethod.status).toBe(405);
  });
});
