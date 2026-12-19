import { describe, it, expect } from 'vitest';
import sessionRoute from '../../api/admin/session.js';
import contentRoute from '../../api/admin/content.js';
// Products (PUT) and discard (POST) share one Vercel Function (/api/admin/draft).
import draftRoute from '../../api/admin/draft.js';
import signUploadRoute from '../../api/admin/sign-upload.js';
import slotRoute from '../../api/admin/slots/[key].js';
import publishRoute from '../../api/admin/publish.js';
import rollbackRoute from '../../api/admin/rollback.js';
import revisionsRoute from '../../api/admin/revisions.js';
import auditRoute from '../../api/admin/audit.js';
import loginRoute from '../../api/admin/login.js';
import callbackRoute from '../../api/admin/callback.js';
import {
  PUBLISHED_KEY,
  DRAFT_KEY,
  getDraft,
  getPublished,
  publishDraft,
  setProductsInDraft,
} from '../../server/content-store.js';
import { SLOTS, SLOT_MAP } from '../../src/config/slots.js';
import { PREVIEW_WIDTH } from '../../server/cloudinary.js';
import seed from '../../content/content.seed.json' with { type: 'json' };
import {
  baseEnv,
  cookieFor,
  cloudAssetFetch,
  createFakeRedis,
  createReq,
  fakeCloud,
  invoke,
  mutationHeaders,
  seedSession,
  CSRF,
  SESSION_ID,
} from './helpers.js';

const productsRoute = draftRoute;
const discardRoute = draftRoute;

const NOW = Date.now();
const SLOT_KEY = 'duo.left.photo';
const SLOT = SLOT_MAP[SLOT_KEY];
const PUBLIC_ID = `${SLOT.folder}/duo-left-photo-abcd1234`;

function cloudAsset(overrides = {}) {
  return {
    public_id: PUBLIC_ID,
    version: 5,
    resource_type: 'image',
    format: 'webp',
    bytes: 300_000,
    width: 1600,
    height: 1066,
    folder: SLOT.folder,
    tags: [`slot:${SLOT_KEY}`, 'mime:image/webp'],
    ...overrides,
  };
}

async function setup({ recentLogin = true, env = {}, sessionOverrides = {} } = {}) {
  const redis = createFakeRedis();
  const session = await seedSession(redis, {
    now: NOW,
    loginAt: recentLogin ? NOW - 60_000 : NOW - 15 * 60 * 1000,
    ...sessionOverrides,
  });
  const deps = {
    env: baseEnv(env),
    redis,
    now: NOW,
    cloud: fakeCloud(),
  };
  return { redis, session, deps };
}

function putSlot({
  key = SLOT_KEY,
  body = { publicId: PUBLIC_ID, version: 5, credit: 'Own photo' },
  asset = cloudAsset(),
  headers,
} = {}) {
  const fetchImpl = cloudAssetFetch(asset);
  return {
    fetchImpl,
    req: createReq({
      method: 'PUT',
      query: { key },
      headers: mutationHeaders(headers),
      body,
    }),
  };
}

describe('session and content endpoints', () => {
  it('GET /api/admin/session describes the signed-in owner', async () => {
    const { deps } = await setup();
    const { status, body } = await invoke(sessionRoute, createReq({ headers: { cookie: cookieFor() } }), deps);
    expect(status).toBe(200);
    expect(body).toEqual({
      login: 'datta',
      userId: '123456',
      csrf: CSRF,
      recentLogin: true,
      loginAt: new Date(NOW - 60_000).toISOString(),
      expiresAt: new Date(NOW - 60_000 + 8 * 60 * 60 * 1000).toISOString(),
    });
  });

  it('GET /api/admin/session is 401 without a session', async () => {
    const { deps } = await setup();
    const { status, body } = await invoke(sessionRoute, createReq(), deps);
    expect(status).toBe(401);
    expect(body.code).toBe('unauthenticated');
  });

  it('GET /api/admin/content returns published, draft, registry and limits', async () => {
    const { deps } = await setup();
    const { status, body } = await invoke(contentRoute, createReq({ headers: { cookie: cookieFor() } }), deps);
    expect(status).toBe(200);
    expect(body.published.version).toBe(seed.version);
    expect(body.draft).toEqual(body.published);
    expect(body.dirty).toBe(false);
    expect(body.revisions).toEqual([]);
    expect(body.audit).toEqual([]);
    expect(body.registry).toHaveLength(SLOTS.length);
    expect(body.registry[0].key).toBe('hero.poster.desktop');
    expect(body.registry[0]).not.toHaveProperty('seedPath', undefined);
    expect(body.registry.find((slot) => slot.key === 'hero.video.desktop').posterSlot).toBe('hero.poster.desktop');
    expect(body.registry.find((slot) => slot.key === 'duo.left.photo').posterSlot).toBeNull();
    expect(body.previews).toEqual({});
    expect(body.limits).toEqual({ publishPerHour: 6, editPerMinute: 60, signUploadPerMinute: 10 });
    expect(body.seedVersion).toBe(seed.version);
  });

  it('GET /api/admin/revisions and /audit return the stored lists', async () => {
    const { deps, redis } = await setup();
    await publishDraft(redis, { by: 'datta', note: 'first', now: NOW - 5000 });
    const headers = { cookie: cookieFor() };
    const revisions = await invoke(revisionsRoute, createReq({ headers }), deps);
    expect(revisions.status).toBe(200);
    expect(revisions.body.revisions).toHaveLength(1);
    expect(revisions.body.revisions[0].content).toBeTruthy();
    const audit = await invoke(auditRoute, createReq({ headers }), deps);
    expect(audit.body.audit[0].action).toBe('publish');
  });
});

describe('PUT /api/admin/draft (products)', () => {
  const validProducts = () => seed.products.map((product) => ({ ...product, name: `${product.name}` }));

  it('updates names and prices in the draft only', async () => {
    const { deps, redis } = await setup();
    const products = validProducts();
    products[0].name = 'Fresh Graphic Tee';
    products[0].price = 24.5;
    const { status, body } = await invoke(
      productsRoute,
      createReq({ method: 'PUT', headers: mutationHeaders(), body: { products } }),
      deps,
    );
    expect(status).toBe(200);
    expect(body.dirty).toBe(true);
    expect(body.draft.products[0]).toEqual({ id: 'graphic-tee', name: 'Fresh Graphic Tee', price: 24.5 });
    expect(redis.store.has(PUBLISHED_KEY)).toBe(false);
    expect(JSON.parse(redis.store.get(DRAFT_KEY)).products[0].name).toBe('Fresh Graphic Tee');
  });

  it('rejects wrong ids, wrong order, markup and malformed prices', async () => {
    const { deps } = await setup();
    const headers = mutationHeaders();

    const wrongOrder = validProducts().reverse();
    const wrongOrderRes = await invoke(
      productsRoute,
      createReq({ method: 'PUT', headers, body: { products: wrongOrder } }),
      deps,
    );
    expect(wrongOrderRes.status).toBe(400);
    expect(wrongOrderRes.body.code).toBe('invalid_products');

    const markedUp = validProducts();
    markedUp[1].name = '<script>alert(1)</script>';
    const markedUpRes = await invoke(
      productsRoute,
      createReq({ method: 'PUT', headers, body: { products: markedUp } }),
      deps,
    );
    expect(markedUpRes.status).toBe(400);

    const control = validProducts();
    control[1].name = 'OG\u0007Runner';
    expect(
      (await invoke(productsRoute, createReq({ method: 'PUT', headers, body: { products: control } }), deps)).status,
    ).toBe(400);

    const badPrice = validProducts();
    badPrice[0].price = 1.234;
    expect(
      (await invoke(productsRoute, createReq({ method: 'PUT', headers, body: { products: badPrice } }), deps)).status,
    ).toBe(400);

    const extraProduct = [...validProducts(), { ...validProducts()[0], id: 'extra-item' }];
    expect(
      (await invoke(productsRoute, createReq({ method: 'PUT', headers, body: { products: extraProduct } }), deps))
        .status,
    ).toBe(400);
  });

  it('requires authentication and CSRF', async () => {
    const { deps } = await setup();
    const body = { products: validProducts() };
    expect(
      (
        await invoke(
          productsRoute,
          createReq({ method: 'PUT', headers: { 'content-type': 'application/json' }, body }),
          deps,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await invoke(
          productsRoute,
          createReq({ method: 'PUT', headers: mutationHeaders({ 'x-sbc-csrf': 'wrong' }), body }),
          deps,
        )
      ).status,
    ).toBe(403);
  });
});

describe('POST /api/admin/draft (discard)', () => {
  it('resets the draft to the published document', async () => {
    const { deps, redis } = await setup();
    await setProductsInDraft(
      redis,
      seed.products.map((product) => ({ ...product, price: product.price + 5 })),
    );
    const { status, body } = await invoke(
      discardRoute,
      createReq({ method: 'POST', headers: mutationHeaders(), body: {} }),
      deps,
    );
    expect(status).toBe(200);
    expect(body.dirty).toBe(false);
    expect(body.draft.products[0].price).toBe(22);
  });
});

describe('POST /api/admin/sign-upload', () => {
  it('returns a server-signed upload for an allowed slot and MIME type', async () => {
    const { deps, redis } = await setup();
    const { status, body } = await invoke(
      signUploadRoute,
      createReq({
        method: 'POST',
        headers: mutationHeaders(),
        body: { slot: SLOT_KEY, mime: 'image/webp' },
      }),
      { ...deps, random: (size) => Buffer.alloc(size, 0xab) },
    );
    expect(status).toBe(200);
    expect(body.slot).toBe(SLOT_KEY);
    expect(body.publicId).toBe(`${SLOT.folder}/duo-left-photo-abababababababab`);
    expect(body.upload.uploadUrl).toBe('https://api.cloudinary.com/v1_1/demo-cloud/image/upload');
    expect(body.upload.params.signature).toMatch(/^[a-f0-9]{40}$/);
    expect(body.upload.params.folder).toBe(SLOT.folder);
    expect(body.upload.params.public_id).toBe('duo-left-photo-abababababababab');
    expect(body.maxBytes).toBe(SLOT.maxBytes);
    expect(body.minWidth).toBe(SLOT.minWidth);
    expect(JSON.stringify(body)).not.toContain('test-secret');
    const audit = JSON.parse(redis.store.get('sbc:audit'));
    expect(audit[0]).toMatchObject({ action: 'upload.sign', by: 'datta', slot: SLOT_KEY, mime: 'image/webp' });
  });

  it('rejects unknown slots, MIME mismatches, SVG and unknown fields', async () => {
    const { deps } = await setup();
    const post = (body) =>
      invoke(signUploadRoute, createReq({ method: 'POST', headers: mutationHeaders(), body }), deps);

    expect((await post({ slot: 'nope.nope', mime: 'image/webp' })).status).toBe(404);
    const mismatch = await post({ slot: 'hero.video.desktop', mime: 'image/webp' });
    expect(mismatch.status).toBe(415);
    expect(mismatch.body.code).toBe('bad_type');
    const svg = await post({ slot: SLOT_KEY, mime: 'image/svg+xml' });
    expect(svg.status).toBe(400);
    expect(svg.body.code).toBe('invalid_upload_request');
    const extra = await post({ slot: SLOT_KEY, mime: 'image/webp', folder: 'evil' });
    expect(extra.status).toBe(400);
    const missing = await post({});
    expect(missing.status).toBe(400);
  });

  it('is rate limited to 10 signed uploads per minute per session', async () => {
    const { deps } = await setup();
    const post = () =>
      invoke(
        signUploadRoute,
        createReq({ method: 'POST', headers: mutationHeaders(), body: { slot: SLOT_KEY, mime: 'image/webp' } }),
        { ...deps, random: (size) => Buffer.alloc(size, 0x11) },
      );
    for (let index = 0; index < 10; index += 1) {
      expect((await post()).status).toBe(200);
    }
    const blocked = await post();
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('rate_limited');
  });
});

describe('PUT / DELETE /api/admin/slots/:key', () => {
  it('attaches a verified upload to the draft and records an audit entry', async () => {
    const { deps, redis } = await setup();
    const { fetchImpl, req } = putSlot();
    const { status, body } = await invoke(slotRoute, req, { ...deps, fetchImpl });
    expect(status).toBe(200);
    expect(body.dirty).toBe(true);
    expect(body.slot).toEqual({
      publicId: PUBLIC_ID,
      version: 5,
      resourceType: 'image',
      format: 'webp',
      bytes: 300_000,
      width: 1600,
      height: 1066,
      credit: 'Own photo',
    });
    expect(body.draft.slots[SLOT_KEY]).toEqual(body.slot);
    expect(body.preview).toEqual({
      slot: SLOT_KEY,
      kind: 'image',
      src: `https://res.cloudinary.com/demo-cloud/image/upload/c_limit,w_${PREVIEW_WIDTH},q_auto,f_webp,fl_strip_profile/v5/${PUBLIC_ID}.webp`,
    });
    expect(JSON.stringify(body)).not.toContain('test-secret');
    expect(JSON.stringify(body)).not.toContain('test-key');
    // Published content stays on the old asset until a publish + rebuild.
    expect(redis.store.has(PUBLISHED_KEY)).toBe(false);
    expect((await getPublished(redis)).slots[SLOT_KEY].publicId).toBeNull();
    expect(fetchImpl.calls).toHaveLength(1);
    expect(fetchImpl.calls[0].url).toContain('https://api.cloudinary.com/v1_1/demo-cloud/resources/image/upload/');
    const audit = JSON.parse(redis.store.get('sbc:audit'));
    expect(audit[0]).toMatchObject({ action: 'slot.update', by: 'datta', slot: SLOT_KEY, format: 'webp' });
  });

  it('exposes the verified draft preview on GET content before publish, leaving published content untouched', async () => {
    const { deps } = await setup();
    const put = putSlot();
    const saved = await invoke(slotRoute, put.req, { ...deps, fetchImpl: put.fetchImpl });
    expect(saved.status).toBe(200);

    const content = await invoke(contentRoute, createReq({ headers: { cookie: cookieFor() } }), deps);
    expect(content.status).toBe(200);
    expect(content.body.dirty).toBe(true);
    expect(content.body.previews[SLOT_KEY]).toEqual(saved.body.preview);
    expect(content.body.draft.slots[SLOT_KEY].publicId).toBe(PUBLIC_ID);
    expect(content.body.published.slots[SLOT_KEY].publicId).toBeNull();
    expect(content.body.published.slots[SLOT_KEY]).toEqual(seed.slots[SLOT_KEY]);
  });

  it('returns a poster preview when a video slot is replaced', async () => {
    const { deps } = await setup();
    const key = 'hero.video.desktop';
    const slot = SLOT_MAP[key];
    const publicId = `${slot.folder}/hero-video-desktop-abcd1234`;
    const put = putSlot({
      key,
      body: { publicId, version: 3 },
      asset: cloudAsset({
        public_id: publicId,
        version: 3,
        resource_type: 'video',
        format: 'mp4',
        bytes: 2_000_000,
        width: 1920,
        height: 1080,
        folder: slot.folder,
        tags: [`slot:${key}`, 'mime:video/mp4'],
      }),
    });
    const { status, body } = await invoke(slotRoute, put.req, { ...deps, fetchImpl: put.fetchImpl });
    expect(status).toBe(200);
    expect(body.slot).toMatchObject({ publicId, resourceType: 'video', format: 'mp4', version: 3 });
    expect(body.preview).toEqual({
      slot: key,
      kind: 'video',
      src: `https://res.cloudinary.com/demo-cloud/video/upload/c_limit,w_${PREVIEW_WIDTH},q_auto,f_webp,so_0/v3/${publicId}.webp`,
    });
  });

  it('keeps the previous draft slot and preview when a replacement fails verification', async () => {
    const { deps, redis } = await setup();
    const first = putSlot();
    const saved = await invoke(slotRoute, first.req, { ...deps, fetchImpl: first.fetchImpl });
    expect(saved.status).toBe(200);

    const secondId = `${SLOT.folder}/duo-left-photo-efgh5678`;
    const failing = putSlot({
      body: { publicId: secondId, version: 6 },
      asset: cloudAsset({ public_id: secondId, version: 6, bytes: SLOT.maxBytes + 1 }),
    });
    const res = await invoke(slotRoute, failing.req, { ...deps, fetchImpl: failing.fetchImpl });
    expect(res.status).toBe(413);
    expect(res.body.code).toBe('too_large');

    expect((await getDraft(redis)).slots[SLOT_KEY].publicId).toBe(PUBLIC_ID);
    const content = await invoke(contentRoute, createReq({ headers: { cookie: cookieFor() } }), deps);
    expect(content.body.previews[SLOT_KEY]).toEqual(saved.body.preview);
    expect(content.body.draft.slots[SLOT_KEY]).toEqual(saved.body.slot);
    expect(content.body.published.slots[SLOT_KEY]).toEqual(seed.slots[SLOT_KEY]);
  });

  it('uses the managed credit line when no credit is supplied', async () => {
    const { deps } = await setup();
    const { fetchImpl, req } = putSlot({ body: { publicId: PUBLIC_ID, version: 5 } });
    const { status, body } = await invoke(slotRoute, req, { ...deps, fetchImpl });
    expect(status).toBe(200);
    expect(body.slot.credit).toBe('Owner-supplied / AI-generated media (admin-managed)');
  });

  it('returns 404 for unknown slots and 400 for malformed bodies', async () => {
    const { deps } = await setup();
    const unknown = putSlot({ key: 'nope.nope' });
    expect((await invoke(slotRoute, unknown.req, { ...deps, fetchImpl: unknown.fetchImpl })).status).toBe(404);

    const malformed = putSlot({ body: { publicId: 'bad id!', version: 1 } });
    const res = await invoke(slotRoute, malformed.req, { ...deps, fetchImpl: malformed.fetchImpl });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('invalid_slot');
  });

  it('rejects uploads from another folder before calling Cloudinary', async () => {
    const { deps } = await setup();
    const { fetchImpl, req } = putSlot({ body: { publicId: 'other-folder/duo-left-photo-abcd1234', version: 5 } });
    const res = await invoke(slotRoute, req, { ...deps, fetchImpl });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('wrong_folder');
    expect(fetchImpl.calls).toHaveLength(0);
  });

  it('re-verifies the asset as stored by Cloudinary (never trusts the browser)', async () => {
    const { deps, redis } = await setup();
    const run = async (assetOverrides) => {
      const put = putSlot({ asset: cloudAsset(assetOverrides) });
      return invoke(slotRoute, put.req, { ...deps, fetchImpl: put.fetchImpl });
    };

    const svg = await run({ format: 'svg', tags: [`slot:${SLOT_KEY}`] });
    expect(svg.status).toBe(415);
    expect(svg.body.code).toBe('bad_format');

    const wrongFormat = await run({ format: 'gif' });
    expect(wrongFormat.status).toBe(415);

    const wrongTag = await run({ tags: ['slot:duo.right.photo'] });
    expect(wrongTag.status).toBe(400);
    expect(wrongTag.body.code).toBe('wrong_tag');

    const noTags = await run({ tags: [] });
    expect(noTags.status).toBe(400);
    expect(noTags.body.code).toBe('wrong_tag');

    const wrongFolder = await run({ folder: 'other-folder' });
    expect(wrongFolder.status).toBe(400);
    expect(wrongFolder.body.code).toBe('wrong_folder');

    // Dynamic folder mode (new Cloudinary accounts): no "folder", only "asset_folder".
    const dynamicWrong = await run({ folder: undefined, asset_folder: 'other-folder' });
    expect(dynamicWrong.status).toBe(400);
    expect(dynamicWrong.body.code).toBe('wrong_folder');

    const mismatch = await run({ public_id: `${SLOT.folder}/something-else` });
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.code).toBe('verify_failed');

    const wrongType = await run({ resource_type: 'video' });
    expect(wrongType.status).toBe(400);
    expect(wrongType.body.code).toBe('wrong_type');

    const tooLarge = await run({ bytes: SLOT.maxBytes + 1 });
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.body.code).toBe('too_large');

    const empty = await run({ bytes: 0 });
    expect(empty.status).toBe(413);

    const noDimensions = await run({ width: 0, height: 0 });
    expect(noDimensions.status).toBe(400);
    expect(noDimensions.body.code).toBe('bad_dimensions');

    // Nothing reached the draft after all those failures.
    expect(await getDraft(redis)).toEqual(await getPublished(redis));
    expect(redis.store.has(DRAFT_KEY)).toBe(false);
  });

  it('accepts any image aspect ratio and small dimensions', async () => {
    const shapes = [
      { width: 800, height: 533 }, // narrower than the seed recommendation
      { width: 1600, height: 1600 }, // square instead of 3:2
      { width: 400, height: 1400 }, // very tall portrait
      { width: 3000, height: 500 }, // very wide panorama
      { width: 1, height: 1 }, // tiny thumbnail
    ];
    for (const shape of shapes) {
      const { deps, redis } = await setup();
      const put = putSlot({ asset: cloudAsset(shape) });
      const { status, body } = await invoke(slotRoute, put.req, { ...deps, fetchImpl: put.fetchImpl });
      expect(status).toBe(200);
      expect(body.slot).toMatchObject(shape);
      expect((await getDraft(redis)).slots[SLOT_KEY]).toMatchObject(shape);
    }
  });

  it('accepts uploads in dynamic folder mode where Cloudinary returns asset_folder instead of folder', async () => {
    for (const assetOverrides of [{ folder: undefined, asset_folder: SLOT.folder }, { folder: undefined }]) {
      const { deps, redis } = await setup();
      const put = putSlot({ asset: cloudAsset(assetOverrides) });
      const { status, body } = await invoke(slotRoute, put.req, { ...deps, fetchImpl: put.fetchImpl });
      expect(status).toBe(200);
      expect(body.slot.publicId).toBe(PUBLIC_ID);
      expect((await getDraft(redis)).slots[SLOT_KEY].publicId).toBe(PUBLIC_ID);
    }
  });

  it('accepts jpeg assets as jpg and normalises the version', async () => {
    const { deps } = await setup();
    const put = putSlot({ asset: cloudAsset({ format: 'jpeg', version: 0 }) });
    const { status, body } = await invoke(slotRoute, put.req, { ...deps, fetchImpl: put.fetchImpl });
    expect(status).toBe(200);
    expect(body.slot.format).toBe('jpg');
    expect(body.slot.version).toBe(1);
  });

  it('returns 502 when Cloudinary verification fails and 503 when not configured', async () => {
    const { deps } = await setup();
    const put = putSlot();
    const failing = async () => ({ ok: false, status: 500, json: async () => ({}) });
    const res = await invoke(slotRoute, put.req, { ...deps, fetchImpl: failing });
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('verify_failed');

    const unconfigured = await invoke(slotRoute, put.req, {
      ...deps,
      fetchImpl: put.fetchImpl,
      cloud: fakeCloud({ configured: false }),
    });
    expect(unconfigured.status).toBe(503);
    expect(unconfigured.body.code).toBe('not_configured');
  });

  it('DELETE resets the slot to its seed asset and needs a recent login', async () => {
    const { deps, redis } = await setup();
    const put = putSlot();
    await invoke(slotRoute, put.req, { ...deps, fetchImpl: put.fetchImpl });
    expect((await getDraft(redis)).slots[SLOT_KEY].publicId).toBe(PUBLIC_ID);

    const del = createReq({ method: 'DELETE', query: { key: SLOT_KEY }, headers: mutationHeaders() });
    const reset = await invoke(slotRoute, del, deps);
    expect(reset.status).toBe(200);
    expect(reset.body.slot).toEqual(seed.slots[SLOT_KEY]);
    expect(reset.body.dirty).toBe(false);
    expect(reset.body.preview).toBeNull();
    const content = await invoke(contentRoute, createReq({ headers: { cookie: cookieFor() } }), deps);
    expect(content.body.previews).toEqual({});

    const stale = await setup({ recentLogin: false });
    const staleRes = await invoke(slotRoute, del, stale.deps);
    expect(staleRes.status).toBe(403);
    expect(staleRes.body.code).toBe('recent_login_required');
  });
});

describe('POST /api/admin/publish and /rollback', () => {
  it('publishes the draft, bumps the version and fires the deploy hook', async () => {
    const { deps, redis } = await setup();
    await setProductsInDraft(
      redis,
      seed.products.map((product) => (product.id === 'graphic-tee' ? { ...product, price: 26 } : product)),
    );
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200 };
    };
    const { status, body } = await invoke(
      publishRoute,
      createReq({ method: 'POST', headers: mutationHeaders(), body: { note: 'Raise tee price' } }),
      { ...deps, env: baseEnv({ VERCEL_DEPLOY_HOOK_URL: 'https://hooks.test/deploy' }), fetchImpl },
    );
    expect(status).toBe(200);
    expect(body.version).toBe(seed.version + 1);
    expect(body.published.products[0].price).toBe(26);
    expect(body.dirty).toBe(false);
    expect(body.deploy).toEqual({ triggered: true, status: 200 });
    expect(calls).toEqual([{ url: 'https://hooks.test/deploy', init: { method: 'POST' } }]);
    const stored = JSON.parse(redis.store.get(PUBLISHED_KEY));
    expect(stored.version).toBe(seed.version + 1);
    expect(stored.products[0].price).toBe(26);
  });

  it('requires a recent login and rejects invalid bodies', async () => {
    const stale = await setup({ recentLogin: false });
    const staleRes = await invoke(
      publishRoute,
      createReq({ method: 'POST', headers: mutationHeaders(), body: {} }),
      stale.deps,
    );
    expect(staleRes.status).toBe(403);
    expect(staleRes.body.code).toBe('recent_login_required');

    const { deps } = await setup();
    const bad = await invoke(
      publishRoute,
      createReq({ method: 'POST', headers: mutationHeaders(), body: { note: 123 } }),
      deps,
    );
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('invalid_publish');
    expect((await invoke(publishRoute, createReq({ method: 'GET' }), deps)).status).toBe(405);
  });

  it('rolls back to a revision as a new version and rejects unknown revisions', async () => {
    const { deps, redis } = await setup();
    const v2 = await publishDraft(redis, { by: 'datta', now: NOW - 10_000 });
    await setProductsInDraft(
      redis,
      seed.products.map((product) => ({ ...product, price: 77 })),
    );
    const v3 = await publishDraft(redis, { by: 'datta', now: NOW - 5000 });
    expect(v2.version).toBe(2);
    expect(v3.version).toBe(3);

    const fetchImpl = async () => ({ ok: true, status: 200 });
    const res = await invoke(
      rollbackRoute,
      createReq({ method: 'POST', headers: mutationHeaders(), body: { revision: 2 } }),
      { ...deps, fetchImpl },
    );
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(4);
    expect(res.body.published.products[0].price).toBe(22);
    expect(res.body.dirty).toBe(false);

    const missing = await invoke(
      rollbackRoute,
      createReq({ method: 'POST', headers: mutationHeaders(), body: { revision: 99 } }),
      deps,
    );
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('unknown_revision');

    const invalid = await invoke(
      rollbackRoute,
      createReq({ method: 'POST', headers: mutationHeaders(), body: { revision: 'two' } }),
      deps,
    );
    expect(invalid.status).toBe(400);
  });
});

describe('POST /api/admin/session (logout)', () => {
  it('destroys the session, clears the cookie and records the audit entry', async () => {
    const { deps, redis } = await setup();
    const { status, headers, body } = await invoke(
      sessionRoute,
      createReq({ method: 'POST', headers: mutationHeaders(), body: {} }),
      deps,
    );
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true });
    expect(headers.get('set-cookie').value).toBe('sbc_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
    expect(redis.store.has(`sbc:session:${SESSION_ID}`)).toBe(false);
    expect(JSON.parse(redis.store.get('sbc:audit'))[0]).toMatchObject({ action: 'logout', by: 'datta' });
  });

  it('refuses logout without the per-session CSRF header', async () => {
    const { deps, redis } = await setup();
    const headers = mutationHeaders();
    delete headers['x-sbc-csrf'];
    const res = await invoke(sessionRoute, createReq({ method: 'POST', headers, body: {} }), deps);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('bad_csrf');
    expect(redis.store.has(`sbc:session:${SESSION_ID}`)).toBe(true);
  });
});

describe('GitHub OAuth entry points', () => {
  it('GET /api/admin/login redirects to GitHub with a state cookie', async () => {
    const { deps } = await setup();
    const { status, headers } = await invoke(
      loginRoute,
      createReq({ headers: { 'x-forwarded-for': '203.0.113.20' } }),
      { ...deps, env: baseEnv(), random: (size) => Buffer.alloc(size, 0x5a) },
    );
    expect(status).toBe(302);
    const location = new URL(headers.get('location').value);
    expect(location.origin).toBe('https://github.com');
    expect(location.pathname).toBe('/login/oauth/authorize');
    expect(location.searchParams.get('client_id')).toBe('client-id');
    expect(location.searchParams.get('redirect_uri')).toBe('https://club.test/api/admin/callback');
    expect(location.searchParams.get('scope')).toBe('read:user');
    expect(location.searchParams.get('state')).toBeTruthy();
    const cookie = headers.get('set-cookie').value;
    expect(cookie).toMatch(/^sbc_oauth_state=[A-Za-z0-9_-]+; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600$/);
  });

  it('GET /api/admin/login is public but rate limited per IP and 503 when unconfigured', async () => {
    const { deps, redis } = await setup();
    const req = createReq({ headers: { 'x-forwarded-for': '203.0.113.21' } });
    const unconfigured = await invoke(loginRoute, req, { ...deps, env: baseEnv({ GITHUB_CLIENT_SECRET: '' }) });
    expect(unconfigured.status).toBe(503);
    expect(unconfigured.body.code).toBe('not_configured');

    for (let index = 0; index < 5; index += 1) {
      await invoke(loginRoute, req, deps);
    }
    const blocked = await invoke(loginRoute, req, deps);
    expect(blocked.status).toBe(429);
    expect(redis.calls.some(([cmd, key]) => cmd === 'INCR' && key.startsWith('sbc:rl:login:203.0.113.21:'))).toBe(true);
  });

  it('GET /api/admin/callback fails closed without setting a session', async () => {
    const { deps, redis } = await setup();
    const run = (query, env = baseEnv()) =>
      invoke(callbackRoute, createReq({ query, headers: { 'x-forwarded-for': '203.0.113.22' } }), { ...deps, env });
    const errorRedirect = (res, code) => {
      expect(res.status).toBe(302);
      expect(res.headers.get('location').value).toBe(`/admin/?error=${code}`);
      expect(res.headers.get('set-cookie').value).toBe(
        'sbc_oauth_state=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0',
      );
    };

    errorRedirect(await run({ code: 'abc', state: 'xyz' }, baseEnv({ GITHUB_OWNER_ID: '' })), 'config');
    errorRedirect(await run({ error: 'access_denied' }, baseEnv()), 'denied');
    errorRedirect(await run({ code: 'abc', state: 'xyz' }), 'state');
    errorRedirect(await run({ code: 'abc', state: 'xyz' }, baseEnv({ ADMIN_URL: '/admin' })), 'state');

    const sessionKeys = [...redis.store.keys()].filter((key) => key.startsWith('sbc:session:'));
    expect(sessionKeys).toEqual([`sbc:session:${SESSION_ID}`]);
  });
});

describe('admin API defaults', () => {
  it('every route returns 404 when ADMIN_ENABLED is not exactly "true"', async () => {
    const routes = [
      sessionRoute,
      contentRoute,
      productsRoute,
      discardRoute,
      signUploadRoute,
      slotRoute,
      publishRoute,
      rollbackRoute,
      revisionsRoute,
      auditRoute,
      loginRoute,
      callbackRoute,
    ];
    const redis = createFakeRedis();
    for (const route of routes) {
      const res = await invoke(route, createReq({ method: 'PUT' }), {
        env: baseEnv({ ADMIN_ENABLED: 'false' }),
        redis,
        now: NOW,
      });
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('not_found');
    }
  });
});
