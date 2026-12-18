import { describe, it, expect } from 'vitest';
import {
  PUBLISHED_KEY,
  DRAFT_KEY,
  REVISIONS_KEY,
  AUDIT_KEY,
  MAX_REVISIONS,
  MAX_AUDIT,
  seedContent,
  normaliseContent,
  validateContent,
  getPublished,
  getDraft,
  isDirty,
  saveDraft,
  getRevisions,
  getAudit,
  appendAudit,
  trimList,
  publishDraft,
  restoreRevision,
  resetSlotInDraft,
  setSlotInDraft,
  setProductsInDraft,
  getContentState,
  triggerDeployHook,
} from '../../server/content-store.js';
import { SLOT_KEYS, SLOT_MAP, MANAGED_CREDIT } from '../../src/config/slots.js';
import {
  cloudinaryFromEnv,
  signParams,
  newPublicId,
  signedUpload,
  fetchAsset,
  imageRenditionUrl,
  videoRenditionUrl,
  videoPosterUrl,
  draftPreview,
  PREVIEW_WIDTH,
} from '../../server/cloudinary.js';
import {
  isNumericOwnerId,
  publicOrigin,
  authConfig,
  createGithubClient,
  newState,
  fetchGithubUser,
} from '../../server/auth.js';
import { createRedis, redisFromEnv } from '../../server/redis.js';
import seed from '../../content/content.seed.json' with { type: 'json' };
import { createFakeRedis, cloudAssetFetch, baseEnv, fakeCloud } from './helpers.js';

const T0 = 1_800_000_000_000;

function managedSlot(key) {
  const slot = SLOT_MAP[key];
  const pad = key.replace(/[^a-z0-9]+/g, '-');
  return {
    publicId: `${slot.folder}/${pad}-abcd1234`,
    version: 4,
    resourceType: slot.kind,
    format: slot.kind === 'video' ? 'mp4' : 'webp',
    bytes: 200_000,
    width: slot.minWidth,
    height: Math.round(slot.minWidth / slot.aspect),
    credit: 'Owner upload',
  };
}

describe('normaliseContent', () => {
  it('returns null for non-objects', () => {
    for (const value of [null, undefined, 'x', 42, [], true]) {
      expect(normaliseContent(value, seed)).toBeNull();
    }
  });

  it('always fills missing products and slots from the seed', () => {
    const doc = normaliseContent({}, seed);
    expect(doc.version).toBe(seed.version);
    expect(doc.updatedAt).toBe(seed.updatedAt);
    expect(doc.products).toEqual(seed.products);
    expect(doc.slots).toEqual(seed.slots);
    expect(Object.keys(doc.slots)).toEqual([...SLOT_KEYS]);
  });

  it('keeps only catalogue product ids and validates names and prices', () => {
    const doc = normaliseContent(
      {
        products: [
          { id: 'graphic-tee', name: '  New Tee  ', price: 21.5 },
          { id: 'og-runner', name: 'x'.repeat(100), price: 'not-a-number' },
          { id: 'rewind-track-jacket', name: '', price: 40 },
          { id: 'rewind-roller', name: 'Roller', price: 99.999 },
          { id: 'made-up', name: 'Injected', price: 1 },
        ],
      },
      seed,
    );
    expect(doc.products).toHaveLength(13);
    expect(doc.products[0]).toEqual({ id: 'graphic-tee', name: 'New Tee', price: 21.5 });
    expect(doc.products[1]).toEqual({ id: 'og-runner', name: 'x'.repeat(40), price: 50 });
    expect(doc.products[2]).toEqual({ id: 'rewind-track-jacket', name: 'Rewind Track Jacket', price: 40 });
    expect(doc.products[11]).toEqual({ id: 'rewind-roller', name: 'Roller', price: 99 });
    expect(doc.products.some((product) => product.id === 'made-up')).toBe(false);
  });

  it('accepts a valid managed slot and rejects tampered entries', () => {
    const good = managedSlot('duo.left.photo');
    const expectGood = normaliseContent({ slots: { 'duo.left.photo': good } }, seed).slots['duo.left.photo'];
    expect(expectGood).toMatchObject({
      publicId: good.publicId,
      resourceType: 'image',
      format: 'webp',
      bytes: 200_000,
    });

    const cases = [
      { ...good, format: 'svg' },
      { ...good, format: 'mp4' },
      { ...good, resourceType: 'video' },
      { ...good, publicId: 'other-folder/duo-left-photo-abcd' },
      { ...good, bytes: 11 * 1024 * 1024 },
      { ...good, publicId: null },
      { ...good, extra: 'field' },
      { ...good, width: 0 },
    ];
    for (const bad of cases) {
      const doc = normaliseContent({ slots: { 'duo.left.photo': bad } }, seed);
      expect(doc.slots['duo.left.photo'], JSON.stringify(bad).slice(0, 120)).toEqual(seed.slots['duo.left.photo']);
    }
  });

  it('accepts a managed video and rejects image formats for video slots', () => {
    const good = managedSlot('hero.video.desktop');
    const accepted = normaliseContent({ slots: { 'hero.video.desktop': good } }, seed);
    expect(accepted.slots['hero.video.desktop'].publicId).toBe(good.publicId);
    const bad = normaliseContent({ slots: { 'hero.video.desktop': { ...good, format: 'webp' } } }, seed);
    expect(bad.slots['hero.video.desktop']).toEqual(seed.slots['hero.video.desktop']);
    const tooBig = normaliseContent({ slots: { 'hero.video.desktop': { ...good, bytes: 61 * 1024 * 1024 } } }, seed);
    expect(tooBig.slots['hero.video.desktop']).toEqual(seed.slots['hero.video.desktop']);
  });

  it('ignores unknown slot keys and preserves valid version metadata', () => {
    const doc = normaliseContent(
      { version: 12, updatedAt: '2026-05-01T10:00:00.000Z', slots: { 'evil.slot': managedSlot('duo.left.photo') } },
      seed,
    );
    expect(doc.version).toBe(12);
    expect(doc.updatedAt).toBe('2026-05-01T10:00:00.000Z');
    expect(doc.slots['evil.slot']).toBeUndefined();
    expect(normaliseContent({ version: 0, updatedAt: 'not a date' }, seed)).toMatchObject({
      version: seed.version,
      updatedAt: seed.updatedAt,
    });
  });

  it('fills a missing credit with the managed default', () => {
    const entry = managedSlot('duo.left.photo');
    const parsed = { ...entry, credit: '' };
    const doc = normaliseContent({ slots: { 'duo.left.photo': parsed } }, seed);
    expect(doc.slots['duo.left.photo'].credit).toBe(MANAGED_CREDIT);
  });
});

describe('published / draft workflow', () => {
  it('getPublished falls back to seed and getDraft falls back to published', async () => {
    const redis = createFakeRedis();
    const published = await getPublished(redis);
    expect(published).toEqual(seedContent());
    expect(await getDraft(redis)).toEqual(published);
    expect(isDirty(published, published)).toBe(false);
  });

  it('reads corrupted Redis JSON as seed content', async () => {
    const redis = createFakeRedis({ [PUBLISHED_KEY]: '{broken' });
    expect(await getPublished(redis)).toEqual(seedContent());
    redis.store.set(DRAFT_KEY, JSON.stringify({ products: 'nope' }));
    expect(await getDraft(redis)).toEqual(seedContent());
  });

  it('saveDraft normalises and stamps updatedAt, rejecting invalid documents', async () => {
    const redis = createFakeRedis();
    const draft = await saveDraft(redis, { products: [{ id: 'graphic-tee', name: 'Tee', price: 20 }] });
    expect(draft.products[0]).toEqual({ id: 'graphic-tee', name: 'Tee', price: 20 });
    expect(Number.isNaN(Date.parse(draft.updatedAt))).toBe(false);
    expect(validateContent(draft).ok).toBe(true);
    expect(JSON.parse(redis.store.get(DRAFT_KEY)).products[0].name).toBe('Tee');
    await expect(saveDraft(redis, null)).rejects.toThrow(/invalid draft/i);
  });

  it('edits products and slots in the draft without touching published', async () => {
    const redis = createFakeRedis();
    const products = seed.products.map((product) => ({ ...product, price: product.price + 1 }));
    const afterProducts = await setProductsInDraft(redis, products);
    expect(afterProducts.products[0].price).toBe(23);
    expect(isDirty(afterProducts, await getPublished(redis))).toBe(true);

    const entry = managedSlot('duo.left.photo');
    const afterSlot = await setSlotInDraft(redis, 'duo.left.photo', entry);
    expect(afterSlot.slots['duo.left.photo'].publicId).toBe(entry.publicId);
    expect(afterSlot.products[0].price).toBe(23);

    const reset = await resetSlotInDraft(redis, 'duo.left.photo');
    expect(reset.slots['duo.left.photo']).toEqual(seed.slots['duo.left.photo']);
    await expect(resetSlotInDraft(redis, 'nope.nope')).rejects.toThrow(/Unknown slot/);
  });

  it('publishes the draft as the next version with a revision and audit entry', async () => {
    const redis = createFakeRedis();
    await setProductsInDraft(
      redis,
      seed.products.map((product) => (product.id === 'graphic-tee' ? { ...product, price: 25 } : product)),
    );
    const published = await publishDraft(redis, { by: 'datta', note: 'Price update', now: T0 });
    expect(published.version).toBe(seed.version + 1);
    expect(published.updatedAt).toBe(new Date(T0).toISOString());
    expect(published.products[0].price).toBe(25);
    expect(JSON.parse(redis.store.get(PUBLISHED_KEY))).toEqual(published);
    expect(JSON.parse(redis.store.get(DRAFT_KEY))).toEqual(published);

    const revisions = await getRevisions(redis);
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toMatchObject({
      version: seed.version + 1,
      by: 'datta',
      note: 'Price update',
      products: 13,
      managedSlots: 0,
    });
    const audit = await getAudit(redis);
    expect(audit[0]).toMatchObject({ action: 'publish', by: 'datta', version: seed.version + 1, note: 'Price update' });
    expect(audit[0].at).toBe(new Date(T0).toISOString());

    const second = await publishDraft(redis, { by: 'datta', now: T0 + 1000 });
    expect(second.version).toBe(seed.version + 2);
    const revisionsAfter = await getRevisions(redis);
    expect(revisionsAfter.map((item) => item.version)).toEqual([seed.version + 2, seed.version + 1]);
    expect(revisionsAfter[0].note).toBe(`Published v${seed.version + 2}`);
  });

  it('restores an earlier revision as a brand-new version', async () => {
    const redis = createFakeRedis();
    const v2 = await publishDraft(redis, { by: 'datta', note: 'v2', now: T0 });
    expect(v2.version).toBe(2);
    await setProductsInDraft(
      redis,
      seed.products.map((product) => ({ ...product, price: 99 })),
    );
    const v3 = await publishDraft(redis, { by: 'datta', note: 'v3', now: T0 + 1000 });
    expect(v3.version).toBe(3);
    expect(v3.products[0].price).toBe(99);

    const restored = await restoreRevision(redis, 2, { by: 'datta', now: T0 + 2000 });
    expect(restored.version).toBe(4);
    expect(restored.products[0].price).toBe(22);
    expect(JSON.parse(redis.store.get(PUBLISHED_KEY)).version).toBe(4);

    const audit = await getAudit(redis);
    expect(audit[0]).toMatchObject({ action: 'rollback', by: 'datta', version: 4, from: 2 });
    const revisions = await getRevisions(redis);
    expect(revisions[0]).toMatchObject({ version: 4, note: 'Rollback to v2' });

    expect(await restoreRevision(redis, 999, { by: 'datta' })).toBeNull();
  });

  it('caps revisions at 20 and audit entries at 200', async () => {
    const redis = createFakeRedis();
    const many = Array.from({ length: 25 }, (_, index) => ({ version: index + 1 }));
    await redis.setJson(REVISIONS_KEY, many);
    await publishDraft(redis, { by: 'datta', now: T0 });
    const revisions = await getRevisions(redis);
    expect(revisions).toHaveLength(MAX_REVISIONS);
    expect(MAX_REVISIONS).toBe(20);

    for (let index = 0; index < 205; index += 1) {
      await appendAudit(redis, { action: 'test', index }, T0 + index);
    }
    const audit = await getAudit(redis);
    expect(audit).toHaveLength(MAX_AUDIT);
    expect(MAX_AUDIT).toBe(200);
    expect(audit[0].index).toBe(204);
    expect(trimList([1, 2, 3], 2)).toEqual([1, 2]);
  });

  it('filters malformed revisions and audit entries', async () => {
    const redis = createFakeRedis({
      [REVISIONS_KEY]: [null, { version: 'x' }, { version: 2 }, 'nope'],
      [AUDIT_KEY]: [null, 'nope', { action: 'ok' }],
    });
    expect(await getRevisions(redis)).toEqual([{ version: 2 }]);
    expect(await getAudit(redis)).toEqual([{ action: 'ok' }]);
    const empty = createFakeRedis({ [REVISIONS_KEY]: 'not-array', [AUDIT_KEY]: 42 });
    expect(await getRevisions(empty)).toEqual([]);
    expect(await getAudit(empty)).toEqual([]);
  });

  it('getContentState returns summaries without revision contents', async () => {
    const redis = createFakeRedis();
    await publishDraft(redis, { by: 'datta', note: 'one', now: T0 });
    await setProductsInDraft(
      redis,
      seed.products.map((product) => ({ ...product, name: `${product.name} v2` })),
    );
    const state = await getContentState(redis);
    expect(state.dirty).toBe(true);
    expect(state.published.version).toBe(2);
    expect(state.draft.products[0].name).toBe('SIDE B Graphic Tee v2');
    expect(state.revisions).toHaveLength(1);
    expect(state.revisions[0].content).toBeUndefined();
    expect(state.audit[0].action).toBe('publish');
  });
});

describe('triggerDeployHook', () => {
  it('does nothing without a configured URL or with a non-https URL', async () => {
    expect(await triggerDeployHook({})).toEqual({ triggered: false, reason: 'not_configured' });
    expect(await triggerDeployHook({ VERCEL_DEPLOY_HOOK_URL: 'http://hooks.test/x' })).toEqual({
      triggered: false,
      reason: 'invalid_url',
    });
  });

  it('POSTs to the hook and reports its status', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 201 };
    };
    const result = await triggerDeployHook({ VERCEL_DEPLOY_HOOK_URL: 'https://hooks.test/deploy' }, fetchImpl);
    expect(result).toEqual({ triggered: true, status: 201 });
    expect(calls).toEqual([{ url: 'https://hooks.test/deploy', init: { method: 'POST' } }]);
  });

  it('reports a non-ok response and never throws on network errors', async () => {
    const failing = async () => ({ ok: false, status: 500 });
    expect(await triggerDeployHook({ VERCEL_DEPLOY_HOOK_URL: 'https://hooks.test/deploy' }, failing)).toEqual({
      triggered: false,
      status: 500,
    });
    const throwing = async () => {
      throw new Error('offline');
    };
    expect(await triggerDeployHook({ VERCEL_DEPLOY_HOOK_URL: 'https://hooks.test/deploy' }, throwing)).toEqual({
      triggered: false,
      reason: 'request_failed',
    });
  });
});

describe('cloudinary helpers', () => {
  it('reads configuration and marks incomplete settings as unconfigured', () => {
    expect(cloudinaryFromEnv(baseEnv())).toEqual({
      cloudName: 'demo-cloud',
      apiKey: 'test-key',
      apiSecret: 'test-secret',
      configured: true,
    });
    expect(cloudinaryFromEnv({}).configured).toBe(false);
    expect(
      cloudinaryFromEnv({ CLOUDINARY_CLOUD_NAME: 'bad name!', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' })
        .configured,
    ).toBe(false);
  });

  it('signs parameters deterministically (sorted, empty values dropped)', () => {
    const signature = signParams({ b: '2', a: '1', empty: '', skip: undefined, c: 3 }, 'secret');
    const expected = signParams({ a: '1', b: '2', c: 3 }, 'secret');
    expect(signature).toBe(expected);
    expect(signature).toMatch(/^[a-f0-9]{40}$/);
    expect(signParams({ a: '1', b: '2', c: 3 }, 'other-secret')).not.toBe(signature);
  });

  it('generates slot-scoped public ids', () => {
    const id = newPublicId(SLOT_MAP['duo.left.photo'], () => Buffer.from('0102030405060708', 'hex'));
    expect(id).toBe('side-b-club/slots/duo-left-photo-0102030405060708');
  });

  it('builds signed upload parameters for images and videos', () => {
    const cloud = fakeCloud();
    const imageSlot = SLOT_MAP['duo.left.photo'];
    const signed = signedUpload({
      cloud,
      slot: imageSlot,
      mime: 'image/webp',
      timestamp: 1700000000,
      publicId: 'side-b-club/slots/duo-left-photo-abcd1234',
    });
    expect(signed.uploadUrl).toBe('https://api.cloudinary.com/v1_1/demo-cloud/image/upload');
    expect(signed.resourceType).toBe('image');
    expect(signed.params.folder).toBe('side-b-club/slots');
    expect(signed.params.public_id).toBe('duo-left-photo-abcd1234');
    expect(signed.params.tags).toBe('slot:duo.left.photo,mime:image/webp');
    expect(signed.params.allowed_formats).toBe('jpg,png,webp,avif');
    expect(signed.params.signature).toBe(
      signParams(
        {
          allowed_formats: signed.params.allowed_formats,
          folder: signed.params.folder,
          public_id: signed.params.public_id,
          tags: signed.params.tags,
          timestamp: 1700000000,
        },
        'test-secret',
      ),
    );
    const serialized = JSON.stringify(signed);
    expect(serialized).not.toContain('test-secret');

    const video = signedUpload({
      cloud,
      slot: SLOT_MAP['hero.video.mobile'],
      mime: 'video/mp4',
      timestamp: 1700000000,
      publicId: 'side-b-club/slots/hero-video-mobile-abcd1234',
    });
    expect(video.uploadUrl).toBe('https://api.cloudinary.com/v1_1/demo-cloud/video/upload');
    expect(video.params.allowed_formats).toBe('mp4,webm');
  });

  it('re-reads an asset through the Admin API with basic auth', async () => {
    const asset = {
      public_id: 'side-b-club/slots/duo-left-photo-abcd1234',
      version: 7,
      resource_type: 'image',
      format: 'WEBP',
      bytes: '12345',
      width: 1600,
      height: 1066,
      folder: 'side-b-club/slots',
      tags: ['slot:duo.left.photo'],
    };
    const fetchImpl = cloudAssetFetch(asset);
    const result = await fetchAsset({
      cloud: fakeCloud(),
      publicId: asset.public_id,
      resourceType: 'image',
      fetchImpl,
    });
    expect(result).toEqual({
      publicId: asset.public_id,
      version: 7,
      resourceType: 'image',
      format: 'webp',
      bytes: 12345,
      width: 1600,
      height: 1066,
      folder: 'side-b-club/slots',
      assetFolder: '',
      tags: ['slot:duo.left.photo'],
    });
    const call = fetchImpl.calls[0];
    expect(call.url).toBe(
      'https://api.cloudinary.com/v1_1/demo-cloud/resources/image/upload/side-b-club%2Fslots%2Fduo-left-photo-abcd1234',
    );
    expect(call.init.headers.Authorization).toBe(`Basic ${Buffer.from('test-key:test-secret').toString('base64')}`);
  });

  it('reads asset_folder from dynamic-folder environments where folder is absent', async () => {
    const asset = {
      public_id: 'side-b-club/slots/duo-left-photo-abcd1234',
      version: 3,
      resource_type: 'image',
      format: 'avif',
      bytes: 5000,
      width: 1500,
      height: 1000,
      asset_folder: 'side-b-club/slots',
      display_name: 'duo-left-photo-abcd1234',
      tags: ['slot:duo.left.photo'],
    };
    const result = await fetchAsset({
      cloud: fakeCloud(),
      publicId: asset.public_id,
      resourceType: 'image',
      fetchImpl: cloudAssetFetch(asset),
    });
    expect(result.folder).toBe('');
    expect(result.assetFolder).toBe('side-b-club/slots');
    expect(result.publicId).toBe(asset.public_id);
  });

  it('fetchAsset throws on missing configuration, HTTP errors and bad payloads', async () => {
    await expect(
      fetchAsset({ cloud: fakeCloud({ configured: false }), publicId: 'x', resourceType: 'image', fetchImpl: fetch }),
    ).rejects.toThrow(/not configured/);
    const notFound = async () => ({ ok: false, status: 404, json: async () => ({}) });
    await expect(
      fetchAsset({ cloud: fakeCloud(), publicId: 'x', resourceType: 'image', fetchImpl: notFound }),
    ).rejects.toThrow(/HTTP 404/);
    const badPayload = async () => ({ ok: true, status: 200, json: async () => null });
    await expect(
      fetchAsset({ cloud: fakeCloud(), publicId: 'x', resourceType: 'image', fetchImpl: badPayload }),
    ).rejects.toThrow(/unexpected payload/);
  });

  it('builds delivery URLs on the public CDN host', () => {
    const cloud = fakeCloud();
    expect(imageRenditionUrl(cloud, 'side-b-club/slots/x', 3, 800, 'webp')).toBe(
      'https://res.cloudinary.com/demo-cloud/image/upload/c_limit,w_800,q_auto,f_webp,fl_strip_profile/v3/side-b-club/slots/x.webp',
    );
    expect(videoRenditionUrl(cloud, 'side-b-club/slots/v', 2, 720)).toBe(
      'https://res.cloudinary.com/demo-cloud/video/upload/c_limit,w_720,q_auto:eco,vc_h264,f_mp4/v2/side-b-club/slots/v.mp4',
    );
    expect(videoPosterUrl(cloud, 'side-b-club/slots/v', 2, 720)).toBe(
      'https://res.cloudinary.com/demo-cloud/video/upload/c_limit,w_720,q_auto,f_webp,so_0/v2/side-b-club/slots/v.webp',
    );
  });

  it('builds bounded draft preview URLs only from verified draft metadata', () => {
    const cloud = fakeCloud();
    const imageSlot = SLOT_MAP['duo.left.photo'];
    const imageValue = managedSlot('duo.left.photo');
    const imagePreview = draftPreview({ cloud, slot: imageSlot, value: imageValue });
    expect(imagePreview).toEqual({
      slot: 'duo.left.photo',
      kind: 'image',
      src: `https://res.cloudinary.com/demo-cloud/image/upload/c_limit,w_${PREVIEW_WIDTH},q_auto,f_webp,fl_strip_profile/v4/${imageValue.publicId}.webp`,
    });
    expect(JSON.stringify(imagePreview)).not.toContain('test-secret');
    expect(JSON.stringify(imagePreview)).not.toContain('test-key');

    // Video slots preview the first-frame poster, never the raw video file.
    const videoSlot = SLOT_MAP['hero.video.desktop'];
    const videoValue = managedSlot('hero.video.desktop');
    expect(draftPreview({ cloud, slot: videoSlot, value: videoValue })).toEqual({
      slot: 'hero.video.desktop',
      kind: 'video',
      src: `https://res.cloudinary.com/demo-cloud/video/upload/c_limit,w_${PREVIEW_WIDTH},q_auto,f_webp,so_0/v4/${videoValue.publicId}.webp`,
    });

    // Seed slots, unconfigured Cloudinary and foreign folders never produce a preview.
    expect(draftPreview({ cloud, slot: imageSlot, value: seed.slots['duo.left.photo'] })).toBeNull();
    expect(draftPreview({ cloud, slot: imageSlot, value: null })).toBeNull();
    expect(draftPreview({ cloud: fakeCloud({ configured: false }), slot: imageSlot, value: imageValue })).toBeNull();
    expect(
      draftPreview({ cloud, slot: imageSlot, value: { ...imageValue, publicId: 'other-folder/duo-left-abcd1234' } }),
    ).toBeNull();
    expect(draftPreview({ cloud, slot: null, value: imageValue })).toBeNull();
  });
});

describe('auth helpers', () => {
  it('accepts only a plain numeric GitHub owner id', () => {
    expect(isNumericOwnerId('123456')).toBe(true);
    expect(isNumericOwnerId(' 42 ')).toBe(true);
    expect(isNumericOwnerId('0')).toBe(false);
    expect(isNumericOwnerId('0123')).toBe(false);
    expect(isNumericOwnerId('datta')).toBe(false);
    expect(isNumericOwnerId('123abc')).toBe(false);
    expect(isNumericOwnerId('')).toBe(false);
    expect(isNumericOwnerId(null)).toBe(false);
  });

  it('resolves the public origin from env or request headers', () => {
    expect(publicOrigin({}, baseEnv({ PUBLIC_ORIGIN: 'https://club.test/' }))).toBe('https://club.test');
    expect(
      publicOrigin({ headers: { 'x-forwarded-host': 'preview.vercel.app', 'x-forwarded-proto': 'https' } }, {}),
    ).toBe('https://preview.vercel.app');
    expect(publicOrigin({ headers: { host: 'localhost:3000' } }, {})).toBe('https://localhost:3000');
    expect(publicOrigin({ headers: { host: 'bad host!' } }, { PUBLIC_ORIGIN: 'javascript:alert(1)' })).toBe('');
  });

  it('requires every OAuth setting and an https redirect URI', () => {
    expect(authConfig(baseEnv())).toMatchObject({ configured: true, ownerId: '123456' });
    expect(authConfig(baseEnv({ GITHUB_OWNER_ID: 'datta' })).configured).toBe(false);
    expect(authConfig(baseEnv({ GITHUB_REDIRECT_URI: 'http://club.test/api/admin/callback' })).configured).toBe(false);
    expect(authConfig({}).configured).toBe(false);
  });

  it('creates URL-safe OAuth state', () => {
    const state = newState();
    expect(state).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(newState()).not.toBe(state);
  });

  it('builds the GitHub authorize URL with state, scopes and no client secret', () => {
    const client = createGithubClient(authConfig(baseEnv()));
    const url = client.createAuthorizationURL('state-123', ['read:user']);
    expect(url.origin).toBe('https://github.com');
    expect(url.pathname).toBe('/login/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('client-id');
    expect(url.searchParams.get('redirect_uri')).toBe('https://club.test/api/admin/callback');
    expect(url.searchParams.get('scope')).toBe('read:user');
    expect(url.searchParams.get('state')).toBe('state-123');
    expect(url.searchParams.get('allow_signup')).toBe('false');
    expect(url.toString()).not.toContain('client-secret');
  });

  it('fetches the GitHub user with a bearer token', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ id: 123456, login: 'datta', extra: 'ignored' }) };
    };
    expect(await fetchGithubUser('token-123', fetchImpl)).toEqual({ id: '123456', login: 'datta' });
    expect(calls[0].url).toBe('https://api.github.com/user');
    expect(calls[0].init.headers.Authorization).toBe('Bearer token-123');

    const failing = async () => ({ ok: false, status: 401, json: async () => ({}) });
    await expect(fetchGithubUser('x', failing)).rejects.toThrow(/HTTP 401/);
    const odd = async () => ({ ok: true, status: 200, json: async () => ({ login: 'no-id' }) });
    await expect(fetchGithubUser('x', odd)).rejects.toThrow(/unexpected user payload/);
  });
});

describe('redis client', () => {
  it('sends commands to the Upstash REST pipeline and unwraps results', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      const body = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () =>
          body.map(([cmd, key]) => ({
            result: cmd === 'GET' ? (key === 'json' ? '{"a":1}' : key === 'missing' ? null : 'v') : 'OK',
          })),
      };
    };
    const redis = createRedis({ url: 'https://redis.test/', token: 'tok', fetchImpl });
    expect(await redis.command('get', 'plain')).toBe('v');
    expect(await redis.getJson('json')).toEqual({ a: 1 });
    expect(await redis.getJson('missing')).toBeNull();
    expect(calls[0].url).toBe('https://redis.test/pipeline');
    expect(calls[0].init.headers.Authorization).toBe('Bearer tok');
    expect(calls[0].init.body).toBe('[["GET","plain"]]');
  });

  it('returns null for corrupt JSON and throws on HTTP or command errors', async () => {
    const corrupt = async () => ({
      ok: true,
      status: 200,
      json: async () => [{ result: '{not json' }],
    });
    expect(await createRedis({ url: 'https://r', token: 't', fetchImpl: corrupt }).getJson('k')).toBeNull();

    const httpError = async () => ({ ok: false, status: 500, json: async () => [] });
    await expect(
      createRedis({ url: 'https://r', token: 't', fetchImpl: httpError }).command('GET', 'k'),
    ).rejects.toThrow(/HTTP 500/);

    const cmdError = async () => ({ ok: true, status: 200, json: async () => [{ error: 'WRONGTYPE' }] });
    await expect(
      createRedis({ url: 'https://r', token: 't', fetchImpl: cmdError }).command('GET', 'k'),
    ).rejects.toThrow(/WRONGTYPE/);

    const badPayload = async () => ({ ok: true, status: 200, json: async () => ({}) });
    await expect(
      createRedis({ url: 'https://r', token: 't', fetchImpl: badPayload }).command('GET', 'k'),
    ).rejects.toThrow(/unexpected payload/);
  });

  it('refuses to build a client without a URL and token', () => {
    expect(() => createRedis({ url: '', token: '' })).toThrow(/not configured/);
    expect(() => createRedis({ url: 'https://r', token: '' })).toThrow(/not configured/);
  });

  it('redisFromEnv prefers the read-only token when asked', () => {
    expect(redisFromEnv({})).toBeNull();
    expect(
      redisFromEnv(
        { UPSTASH_REDIS_REST_URL: 'https://r', UPSTASH_REDIS_REST_READONLY_TOKEN: 'ro' },
        { readonly: true },
      ),
    ).not.toBeNull();
    expect(redisFromEnv({ UPSTASH_REDIS_REST_URL: 'https://r' })).toBeNull();
  });
});
