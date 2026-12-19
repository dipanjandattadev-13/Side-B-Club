import { describe, it, expect } from 'vitest';
import sessionRoute from '../../api/admin/session.js';
import contentRoute from '../../api/admin/content.js';
import signUploadRoute from '../../api/admin/sign-upload.js';
import slotRoute from '../../api/admin/slots/[key].js';
import loginRoute from '../../api/admin/login.js';
import callbackRoute from '../../api/admin/callback.js';
import { PUBLISHED_KEY, getPublished, seedContent, setSlotPublished } from '../../server/content-store.js';
import { MEDIA_PENDING_KEY, managedEntries } from '../../server/media-cleanup.js';
import { SLOTS, SLOT_MAP } from '../../src/config/slots.js';
import { PREVIEW_WIDTH } from '../../server/cloudinary.js';
import seed from '../../content/content.seed.json' with { type: 'json' };
import {
  baseEnv,
  cookieFor,
  createFakeRedis,
  createReq,
  fakeCloud,
  invoke,
  mutationHeaders,
  seedSession,
  CSRF,
  SESSION_ID,
} from './helpers.js';

const NOW = Date.now();
const SLOT_KEY = 'duo.left.photo';
const SLOT = SLOT_MAP[SLOT_KEY];
const PUBLIC_ID = `${SLOT.folder}/duo-left-photo-abcd1234`;
const PUBLIC_ID_2 = `${SLOT.folder}/duo-left-photo-efgh5678`;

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

async function setup({ env = {}, sessionOverrides = {} } = {}) {
  const redis = createFakeRedis();
  await seedSession(redis, { now: NOW, loginAt: NOW - 60_000, ...sessionOverrides });
  const deps = { env: baseEnv(env), redis, now: NOW, cloud: fakeCloud() };
  return { redis, deps };
}

/**
 * Fake Cloudinary Admin API. Handles:
 *   GET  /resources/<type>/upload/<id>      -> asset (verification)
 *   GET  /resources/<type>/upload?prefix=…  -> listed folder assets (sweep)
 *   DELETE /resources/<type>/upload?id=…    -> destroys (invalidate=true)
 */
function cloudinaryFetch({ asset = cloudAsset(), listed = {}, failDelete = false } = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase();
    const text = String(url);
    calls.push({ url: text, method, headers: init.headers });
    if (method === 'GET' && text.includes('prefix=')) {
      const type = text.includes('/resources/video/') ? 'video' : 'image';
      return { ok: true, status: 200, json: async () => ({ resources: listed[type] || [] }) };
    }
    if (method === 'GET') {
      if (asset === 'fail') return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => asset };
    }
    if (method === 'DELETE') {
      if (failDelete === true) return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ result: 'ok' }) };
    }
    return { ok: false, status: 500, json: async () => ({}) };
  };
  fn.calls = calls;
  fn.deletes = () => calls.filter((call) => call.method === 'DELETE').map((call) => call.url);
  return fn;
}

function putSlot({
  key = SLOT_KEY,
  body = { publicId: PUBLIC_ID, version: 5, credit: 'Own photo' },
  asset = cloudAsset(),
  listed = {},
  failDelete = false,
  headers,
} = {}) {
  const fetchImpl = cloudinaryFetch({ asset, listed, failDelete });
  return {
    fetchImpl,
    req: createReq({ method: 'PUT', query: { key }, headers: mutationHeaders(headers), body }),
  };
}

/** Run PUT /api/admin/slots/:key with full admin deps. */
function upload(deps, options = {}) {
  const put = putSlot(options);
  return invoke(slotRoute, put.req, { ...deps, fetchImpl: put.fetchImpl }).then((out) => ({
    ...out,
    fetchImpl: put.fetchImpl,
  }));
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

  it('GET /api/admin/content returns the live published document, fixed registry and limits', async () => {
    const { deps } = await setup();
    const { status, body } = await invoke(contentRoute, createReq({ headers: { cookie: cookieFor() } }), deps);
    expect(status).toBe(200);
    expect(body.published.version).toBe(seed.version);
    expect(body.seedVersion).toBe(seed.version);
    expect(body.registry).toHaveLength(SLOTS.length);
    expect(body.registry[0].key).toBe('hero.poster.desktop');
    expect(body.registry.find((slot) => slot.key === 'hero.video.desktop').posterSlot).toBe('hero.poster.desktop');
    expect(body.registry.find((slot) => slot.key === 'duo.left.photo').posterSlot).toBeNull();
    expect(body.previews).toEqual({});
    expect(body.limits).toEqual({ editPerMinute: 60, signUploadPerMinute: 10 });
    // The old draft/revision workflow is gone from the payload.
    expect(body).not.toHaveProperty('draft');
    expect(body).not.toHaveProperty('revisions');
    expect(body).not.toHaveProperty('audit');
  });

  it('GET /api/admin/content exposes previews for uploaded slots', async () => {
    const { deps } = await setup();
    const saved = await upload(deps);
    expect(saved.status).toBe(200);
    const content = await invoke(contentRoute, createReq({ headers: { cookie: cookieFor() } }), deps);
    expect(content.body.previews[SLOT_KEY]).toEqual(saved.body.preview);
    expect(content.body.published.slots[SLOT_KEY].publicId).toBe(PUBLIC_ID);
  });
});

describe('POST /api/admin/sign-upload', () => {
  it('returns a server-signed upload for an allowed slot and MIME type', async () => {
    const { deps, redis } = await setup();
    const { status, body } = await invoke(
      signUploadRoute,
      createReq({ method: 'POST', headers: mutationHeaders(), body: { slot: SLOT_KEY, mime: 'image/webp' } }),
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

describe('PUT /api/admin/slots/:key (live immediately + old file deleted)', () => {
  it('attaches a verified upload straight to the published document and records an audit entry', async () => {
    const { deps, redis } = await setup();
    const { status, body, fetchImpl } = await upload(deps);
    expect(status).toBe(200);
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
    expect(body.preview).toEqual({
      slot: SLOT_KEY,
      kind: 'image',
      src: `https://res.cloudinary.com/demo-cloud/image/upload/c_limit,w_${PREVIEW_WIDTH},q_auto,f_webp,fl_strip_profile/v5/${PUBLIC_ID}.webp`,
    });
    expect(body.deleted).toBe(0);
    // Live immediately: the published document is bumped and already holds the upload.
    expect(body.content.version).toBe(seed.version + 1);
    const stored = JSON.parse(redis.store.get(PUBLISHED_KEY));
    expect(stored.version).toBe(seed.version + 1);
    expect(stored.slots[SLOT_KEY]).toEqual(body.slot);
    expect((await getPublished(redis)).slots[SLOT_KEY].publicId).toBe(PUBLIC_ID);
    // No draft exists any more.
    expect(redis.store.has('sbc:draft')).toBe(false);
    expect(redis.store.has('sbc:revisions')).toBe(false);
    expect(JSON.stringify(body)).not.toContain('test-secret');
    expect(JSON.stringify(body)).not.toContain('test-key');
    // Verification ran first, then the orphan sweep listed the folder; nothing to delete.
    expect(fetchImpl.calls[0].url).toContain('https://api.cloudinary.com/v1_1/demo-cloud/resources/image/upload/');
    expect(fetchImpl.calls.some((call) => call.url.includes('prefix='))).toBe(true);
    expect(fetchImpl.deletes()).toEqual([]);
    const audit = JSON.parse(redis.store.get('sbc:audit'));
    expect(audit[0]).toMatchObject({ action: 'slot.update', by: 'datta', slot: SLOT_KEY, format: 'webp' });
  });

  it('replacing an uploaded slot permanently deletes the previous Cloudinary file', async () => {
    const { deps, redis } = await setup();
    const first = await upload(deps);
    expect(first.status).toBe(200);

    const second = await upload(deps, {
      body: { publicId: PUBLIC_ID_2, version: 6 },
      asset: cloudAsset({ public_id: PUBLIC_ID_2, version: 6 }),
    });
    expect(second.status).toBe(200);
    expect(second.body.slot.publicId).toBe(PUBLIC_ID_2);
    expect(second.body.deleted).toBe(1);
    expect(second.body.content.slots[SLOT_KEY].publicId).toBe(PUBLIC_ID_2);
    expect(JSON.parse(redis.store.get(PUBLISHED_KEY)).slots[SLOT_KEY].publicId).toBe(PUBLIC_ID_2);

    const deletes = second.fetchImpl.deletes();
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toContain('/resources/image/upload?');
    expect(deletes[0]).toContain(`public_id=${encodeURIComponent(PUBLIC_ID)}`);
    expect(deletes[0]).toContain('invalidate=true');
    const deleteCall = second.fetchImpl.calls.find((call) => call.method === 'DELETE');
    expect(deleteCall.headers.Authorization).toBe(`Basic ${Buffer.from('test-key:test-secret').toString('base64')}`);
    // The new asset itself is never deleted.
    expect(deletes.join(' ')).not.toContain(encodeURIComponent(PUBLIC_ID_2));
  });

  it('sweeps leftover uploads in the app folder, but never ones the live site still uses', async () => {
    const { deps } = await setup();
    const old = { public_id: `${SLOT.folder}/duo-left-photo-old00001`, created_at: '2026-12-01T00:00:00Z' };
    const young = { public_id: `${SLOT.folder}/duo-left-photo-new00001`, created_at: new Date(NOW).toISOString() };
    const { status, body, fetchImpl } = await upload(deps, { listed: { image: [old, young] } });
    expect(status).toBe(200);
    const deletes = fetchImpl.deletes();
    // The old leftover is deleted; the fresh one (possibly an in-flight upload) and the slot itself stay.
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toContain(encodeURIComponent(old.public_id));
    expect(deletes.join(' ')).not.toContain(encodeURIComponent(young.public_id));
    expect(deletes.join(' ')).not.toContain(encodeURIComponent(PUBLIC_ID));
    expect(body.deleted).toBe(1);
  });

  it('keeps the upload live even if deleting the old file fails, and retries it on the next upload', async () => {
    const { deps, redis } = await setup();
    await upload(deps);
    const failing = await upload(deps, {
      body: { publicId: PUBLIC_ID_2, version: 6 },
      asset: cloudAsset({ public_id: PUBLIC_ID_2, version: 6 }),
      failDelete: true,
    });
    expect(failing.status).toBe(200);
    expect(failing.body.deleted).toBe(0);
    expect(failing.body.content.slots[SLOT_KEY].publicId).toBe(PUBLIC_ID_2);
    const pending = JSON.parse(redis.store.get(MEDIA_PENDING_KEY));
    expect(pending.map((entry) => entry.publicId)).toEqual([PUBLIC_ID]);

    const thirdId = `${SLOT.folder}/duo-left-photo-ijkl9012`;
    const retry = await upload(deps, {
      body: { publicId: thirdId, version: 7 },
      asset: cloudAsset({ public_id: thirdId, version: 7 }),
    });
    expect(retry.status).toBe(200);
    const deletes = retry.fetchImpl.deletes();
    // Retries the failed delete plus deletes the upload it just replaced.
    expect(deletes.some((url) => url.includes(encodeURIComponent(PUBLIC_ID)))).toBe(true);
    expect(deletes.some((url) => url.includes(encodeURIComponent(PUBLIC_ID_2)))).toBe(true);
    expect(JSON.parse(redis.store.get(MEDIA_PENDING_KEY))).toEqual([]);
  });

  it('returns a poster preview when a video slot is replaced', async () => {
    const { deps } = await setup();
    const key = 'hero.video.desktop';
    const slot = SLOT_MAP[key];
    const publicId = `${slot.folder}/hero-video-desktop-abcd1234`;
    const { status, body } = await upload(deps, {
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
    expect(status).toBe(200);
    expect(body.slot).toMatchObject({ publicId, resourceType: 'video', format: 'mp4', version: 3 });
    expect(body.preview).toEqual({
      slot: key,
      kind: 'video',
      src: `https://res.cloudinary.com/demo-cloud/video/upload/c_limit,w_${PREVIEW_WIDTH},q_auto,f_webp,so_0/v3/${publicId}.webp`,
    });
  });

  it('deletes a rejected upload that belongs to this slot and leaves the live slot untouched', async () => {
    const { deps, redis } = await setup();
    const res = await upload(deps, {
      body: { publicId: PUBLIC_ID, version: 5 },
      asset: cloudAsset({ bytes: SLOT.maxBytes + 1 }),
    });
    expect(res.status).toBe(413);
    expect(res.body.code).toBe('too_large');
    expect(res.fetchImpl.deletes()).toHaveLength(1);
    expect(res.fetchImpl.deletes()[0]).toContain(encodeURIComponent(PUBLIC_ID));
    // Nothing reached the published document.
    expect((await getPublished(redis)).slots[SLOT_KEY]).toEqual(seed.slots[SLOT_KEY]);
    expect(redis.store.has(PUBLISHED_KEY)).toBe(false);
  });

  it('re-verifies the asset as stored by Cloudinary (never trusts the browser)', async () => {
    const { deps, redis } = await setup();
    const run = (asset) => upload(deps, { asset: cloudAsset(asset) });

    const svg = await run({ format: 'svg', tags: [`slot:${SLOT_KEY}`] });
    expect(svg.status).toBe(415);
    expect(svg.body.code).toBe('bad_format');
    expect(svg.fetchImpl.deletes()).toHaveLength(1);

    const wrongFormat = await run({ format: 'gif' });
    expect(wrongFormat.status).toBe(415);

    const wrongTag = await run({ tags: ['slot:duo.right.photo'] });
    expect(wrongTag.status).toBe(400);
    expect(wrongTag.body.code).toBe('wrong_tag');
    // A foreign asset (no matching slot tag) is never deleted.
    expect(wrongTag.fetchImpl.deletes()).toEqual([]);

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

    // Nothing was published by any of those failures.
    expect(await getPublished(redis)).toEqual(seedContent());
    expect(redis.store.has(PUBLISHED_KEY)).toBe(false);
  });

  it('accepts any image aspect ratio and small dimensions', async () => {
    const shapes = [
      { width: 800, height: 533 },
      { width: 1600, height: 1600 },
      { width: 400, height: 1400 },
      { width: 3000, height: 500 },
      { width: 1, height: 1 },
    ];
    for (const shape of shapes) {
      const { deps, redis } = await setup();
      const { status, body } = await upload(deps, { asset: cloudAsset(shape) });
      expect(status).toBe(200);
      expect(body.slot).toMatchObject(shape);
      expect((await getPublished(redis)).slots[SLOT_KEY]).toMatchObject(shape);
    }
  });

  it('accepts uploads in dynamic folder mode where Cloudinary returns asset_folder instead of folder', async () => {
    for (const assetOverrides of [{ folder: undefined, asset_folder: SLOT.folder }, { folder: undefined }]) {
      const { deps, redis } = await setup();
      const { status, body } = await upload(deps, { asset: cloudAsset(assetOverrides) });
      expect(status).toBe(200);
      expect(body.slot.publicId).toBe(PUBLIC_ID);
      expect((await getPublished(redis)).slots[SLOT_KEY].publicId).toBe(PUBLIC_ID);
    }
  });

  it('accepts jpeg assets as jpg and normalises the version', async () => {
    const { deps } = await setup();
    const { status, body } = await upload(deps, { asset: cloudAsset({ format: 'jpeg', version: 0 }) });
    expect(status).toBe(200);
    expect(body.slot.format).toBe('jpg');
    expect(body.slot.version).toBe(1);
  });

  it('returns 404 for unknown slots, 400 for malformed bodies and 405 for DELETE', async () => {
    const { deps } = await setup();
    const unknown = await upload(deps, { key: 'nope.nope' });
    expect(unknown.status).toBe(404);

    const malformed = await upload(deps, { body: { publicId: 'bad id!', version: 1 } });
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe('invalid_slot');

    const del = createReq({ method: 'DELETE', query: { key: SLOT_KEY }, headers: mutationHeaders() });
    expect((await invoke(slotRoute, del, deps)).status).toBe(405);
  });

  it('rejects uploads from another folder before calling Cloudinary', async () => {
    const { deps } = await setup();
    const put = putSlot({ body: { publicId: 'other-folder/duo-left-photo-abcd1234', version: 5 } });
    const res = await invoke(slotRoute, put.req, { ...deps, fetchImpl: put.fetchImpl });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('wrong_folder');
    expect(put.fetchImpl.calls).toHaveLength(0);
  });

  it('returns 502 when Cloudinary verification fails and 503 when not configured', async () => {
    const { deps } = await setup();
    const failing = await upload(deps, { asset: 'fail' });
    expect(failing.status).toBe(502);
    expect(failing.body.code).toBe('verify_failed');

    const put = putSlot();
    const unconfigured = await invoke(slotRoute, put.req, {
      ...deps,
      fetchImpl: put.fetchImpl,
      cloud: fakeCloud({ configured: false }),
    });
    expect(unconfigured.status).toBe(503);
    expect(unconfigured.body.code).toBe('not_configured');
  });
});

describe('content store direct publish helper', () => {
  it('setSlotPublished bumps the published version and stores the verified entry', async () => {
    const redis = createFakeRedis();
    const entry = {
      publicId: PUBLIC_ID,
      version: 5,
      resourceType: 'image',
      format: 'webp',
      bytes: 300_000,
      width: 1600,
      height: 1066,
      credit: 'Owner upload',
    };
    const published = await setSlotPublished(redis, SLOT_KEY, entry, { now: NOW });
    expect(published.version).toBe(seed.version + 1);
    expect(published.updatedAt).toBe(new Date(NOW).toISOString());
    expect(published.slots[SLOT_KEY]).toEqual(entry);
    expect(JSON.parse(redis.store.get(PUBLISHED_KEY))).toEqual(published);
    expect(managedEntries(published)).toEqual([{ publicId: PUBLIC_ID, resourceType: 'image', slot: SLOT_KEY }]);
    await expect(setSlotPublished(redis, 'nope.nope', entry)).rejects.toThrow(/Unknown slot/);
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
    const routes = [sessionRoute, contentRoute, signUploadRoute, slotRoute, loginRoute, callbackRoute];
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
