import { describe, it, expect, afterEach, vi } from 'vitest';
import http from 'node:http';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import seed from '../../content/content.seed.json' with { type: 'json' };

const repoRoot = resolve(import.meta.dirname, '../..');
const originalCwd = process.cwd();

function startFakeUpstash(store, { rejectTokens = [] } = {}) {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      if (rejectTokens.includes(token)) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      const commands = JSON.parse(body);
      const results = commands.map(([cmd, ...args]) => {
        if (String(cmd).toUpperCase() === 'GET') return { result: store[args[0]] ?? null };
        return { result: null };
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(results));
    });
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

function publishedWithSlot(version, asset) {
  const doc = structuredClone(seed);
  doc.version = version;
  doc.slots['duo.left.photo'] = {
    publicId: 'side-b-club/slots/duo-left-photo-abcd1234',
    version: 7,
    resourceType: 'image',
    format: 'webp',
    bytes: 300_000,
    width: 1600,
    height: 1066,
    credit: 'Owner-supplied / AI-generated media (admin-managed)',
    ...asset,
  };
  return doc;
}

/** Fake Cloudinary delivery host: returns tiny deterministic bytes per URL. */
function cloudinaryFetch(calls) {
  return async (url, init) => {
    if (String(url).includes('127.0.0.1')) return fetch(url, init);
    calls.push(String(url));
    return new Response(Buffer.from(`rendition:${url}`), { status: 200 });
  };
}

let tempDir = null;
let server = null;

afterEach(() => {
  process.chdir(originalCwd);
  if (server) server.close();
  server = null;
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  tempDir = null;
});

async function setupTempDir() {
  tempDir = mkdtempSync(join(tmpdir(), 'sbc-sync-'));
  cpSync(join(repoRoot, 'content', 'content.seed.json'), join(tempDir, 'content', 'content.seed.json'));
  cpSync(join(repoRoot, 'public', 'media'), join(tempDir, 'public', 'media'), { recursive: true });
  rmSync(join(tempDir, 'public', 'media', 'managed'), { recursive: true, force: true });
  rmSync(join(tempDir, 'public', 'media', 'media-manifest.json'), { force: true });
  process.chdir(tempDir);
}

async function runSync({ env, fetchImpl }) {
  // ROOT is captured at module load from process.cwd(); re-import after chdir.
  vi.resetModules();
  const mod = await import('../../scripts/sync-media.mjs');
  return mod.syncMedia({ env, fetchImpl });
}

describe('sync-media build sync (Redis + Cloudinary)', () => {
  it('reads published content from Redis and gives every managed asset a new hashed URL', async () => {
    await setupTempDir();
    const published = publishedWithSlot(4, {});
    server = await startFakeUpstash({ 'sbc:published': JSON.stringify(published) });
    const url = `http://127.0.0.1:${server.address().port}`;
    const env = {
      UPSTASH_REDIS_REST_URL: url,
      UPSTASH_REDIS_REST_TOKEN: 'rw-token',
      UPSTASH_REDIS_REST_READONLY_TOKEN: 'ro-token',
      CLOUDINARY_CLOUD_NAME: 'demo-cloud',
      CLOUDINARY_API_KEY: 'key',
      CLOUDINARY_API_SECRET: 'secret',
    };
    const calls = [];

    const result = await runSync({ env, fetchImpl: cloudinaryFetch(calls) });
    expect(result.content.version).toBe(4);

    const manifest = JSON.parse(readFileSync(join(tempDir, 'public', 'media', 'media-manifest.json'), 'utf8'));
    const entry = manifest.slots['duo.left.photo'];
    expect(entry.source).toBe('managed');
    // Content-addressed: slot + width + short hash from publicId@version.
    expect(entry.src).toMatch(/^media\/managed\/duo-left-photo-1200-[0-9a-f]{10}\.webp$/);
    expect(entry.sources.map((source) => source.webp)).toEqual([
      expect.stringMatching(/^media\/managed\/duo-left-photo-480-[0-9a-f]{10}\.webp$/),
      expect.stringMatching(/^media\/managed\/duo-left-photo-800-[0-9a-f]{10}\.webp$/),
      expect.stringMatching(/^media\/managed\/duo-left-photo-1200-[0-9a-f]{10}\.webp$/),
    ]);
    expect(entry.sources.every((source) => source.avif)).toBe(true);
    for (const source of entry.sources) {
      expect(existsSync(join(tempDir, 'public', source.webp))).toBe(true);
      expect(existsSync(join(tempDir, 'public', source.avif))).toBe(true);
    }
    // 3 widths x (webp + avif) renditions downloaded from Cloudinary.
    expect(calls).toHaveLength(6);
    expect(calls.every((call) => call.startsWith('https://res.cloudinary.com/demo-cloud/'))).toBe(true);

    const generated = JSON.parse(readFileSync(join(tempDir, 'public', 'content', 'content.generated.json'), 'utf8'));
    expect(generated.version).toBe(4);
    expect(generated.slots['duo.left.photo'].publicId).toBe('side-b-club/slots/duo-left-photo-abcd1234');
  });

  it('falls back to the read-write token when the read-only token is rejected, and changes the URL on version bump', async () => {
    await setupTempDir();
    const first = publishedWithSlot(2, {});
    server = await startFakeUpstash(
      { 'sbc:published': JSON.stringify(first) },
      { rejectTokens: ['bad-readonly-token'] },
    );
    const url = `http://127.0.0.1:${server.address().port}`;
    const env = {
      UPSTASH_REDIS_REST_URL: url,
      UPSTASH_REDIS_REST_TOKEN: 'good-rw-token',
      UPSTASH_REDIS_REST_READONLY_TOKEN: 'bad-readonly-token',
      CLOUDINARY_CLOUD_NAME: 'demo-cloud',
      CLOUDINARY_API_KEY: 'key',
      CLOUDINARY_API_SECRET: 'secret',
    };

    const result = await runSync({ env, fetchImpl: cloudinaryFetch([]) });
    expect(result.content.version).toBe(2);
    const manifestA = JSON.parse(readFileSync(join(tempDir, 'public', 'media', 'media-manifest.json'), 'utf8'));
    const srcA = manifestA.slots['duo.left.photo'].src;
    expect(manifestA.slots['duo.left.photo'].source).toBe('managed');

    // Same publicId, new version -> brand-new hashed URLs (no stale cache hit).
    rmSync(join(tempDir, 'public', 'media', 'managed'), { recursive: true, force: true });
    const next = publishedWithSlot(3, { version: 8 });
    server.close();
    server = await startFakeUpstash({ 'sbc:published': JSON.stringify(next) });
    env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${server.address().port}`;

    const second = await runSync({ env, fetchImpl: cloudinaryFetch([]) });
    expect(second.content.version).toBe(3);
    const manifestB = JSON.parse(readFileSync(join(tempDir, 'public', 'media', 'media-manifest.json'), 'utf8'));
    const srcB = manifestB.slots['duo.left.photo'].src;
    expect(srcB).not.toBe(srcA);
    expect(srcB).toMatch(/^media\/managed\/duo-left-photo-1200-[0-9a-f]{10}\.webp$/);
  });

  it('falls back to seed content when Redis is unreachable or unconfigured', async () => {
    await setupTempDir();
    const result = await runSync({ env: {}, fetchImpl: cloudinaryFetch([]) });
    expect(result.content.version).toBe(seed.version);
    const manifest = JSON.parse(readFileSync(join(tempDir, 'public', 'media', 'media-manifest.json'), 'utf8'));
    expect(manifest.slots['duo.left.photo'].source).toBe('seed');
  });
});
