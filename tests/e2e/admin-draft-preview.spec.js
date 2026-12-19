import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SLOTS, SLOT_MAP, VIDEO_POSTER_SLOT } from '../../src/config/slots.js';

/* Admin draft-preview workflow with a mocked admin API and mocked Cloudinary.
   No real Redis, Cloudinary or GitHub credentials are involved: these tests
   exercise the admin UI's own behaviour (draft preview after upload, preview
   after reopening before publish, video poster preview, failed upload, reset). */

const root = resolve(import.meta.dirname, '../..');
const seedDoc = () => JSON.parse(readFileSync(resolve(root, 'content/content.seed.json'), 'utf8'));

const registry = SLOTS.map((slot) => ({
  key: slot.key,
  kind: slot.kind,
  section: slot.section,
  label: slot.label,
  where: slot.where,
  aspectLabel: slot.aspectLabel,
  minWidth: slot.minWidth,
  maxBytes: slot.maxBytes,
  widths: slot.widths,
  renderWidth: slot.renderWidth,
  seedPath: slot.seedPath,
  seedWidth: slot.seedWidth,
  seedHeight: slot.seedHeight,
  posterSlot: VIDEO_POSTER_SLOT[slot.key] ?? null,
}));

// 1x1 transparent PNG served for mocked Cloudinary preview URLs.
const PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function previewSrcFor(slot, entry) {
  return slot.kind === 'video'
    ? `https://res.cloudinary.com/demo-cloud/video/upload/c_limit,w_640,q_auto,f_webp,so_0/v${entry.version}/${entry.publicId}.webp`
    : `https://res.cloudinary.com/demo-cloud/image/upload/c_limit,w_640,q_auto,f_webp,fl_strip_profile/v${entry.version}/${entry.publicId}.webp`;
}

async function mockAdmin(page) {
  const published = seedDoc();
  const draft = seedDoc();
  const state = { published, draft, previews: {}, dirty: false, revisions: [], audit: [] };
  const control = { failNextPut: null, uploads: [] };
  const pendingUploads = [];
  let uploadCounter = 0;

  await page.route('https://res.cloudinary.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL_PNG }),
  );
  await page.route('https://api.cloudinary.com/**', (route) => {
    const item = pendingUploads.shift();
    if (!item) return route.fulfill({ status: 500, json: { error: { message: 'unexpected upload' } } });
    return route.fulfill({ json: { public_id: item.publicId, version: item.version } });
  });

  await page.route('**/api/admin/session', (route) =>
    route.fulfill({
      json: {
        login: 'datta',
        userId: '123456',
        csrf: 'a'.repeat(64),
        recentLogin: true,
        loginAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      },
    }),
  );
  await page.route('**/api/admin/content', (route) =>
    route.fulfill({
      json: {
        ...state,
        seedVersion: published.version,
        registry,
        previews: state.previews,
        limits: { publishPerHour: 6, editPerMinute: 60, signUploadPerMinute: 10 },
      },
    }),
  );
  await page.route('**/api/admin/sign-upload', async (route) => {
    const { slot: key, mime } = route.request().postDataJSON();
    const slot = SLOT_MAP[key];
    uploadCounter += 1;
    const publicId = `${slot.folder}/${key.replace(/[^a-z0-9]+/g, '-')}-${String(uploadCounter).padStart(4, '0')}abcd`;
    const version = 7;
    pendingUploads.push({ publicId, version });
    const kindPath = slot.kind === 'video' ? 'video' : 'image';
    await route.fulfill({
      json: {
        slot: key,
        publicId,
        credit: 'Owner-supplied / AI-generated media (admin-managed)',
        maxBytes: slot.maxBytes,
        minWidth: slot.minWidth,
        aspectLabel: slot.aspectLabel,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        upload: {
          cloudName: 'demo-cloud',
          apiKey: 'test-key',
          uploadUrl: `https://api.cloudinary.com/v1_1/demo-cloud/${kindPath}/upload`,
          resourceType: kindPath,
          params: {
            allowed_formats: slot.kind === 'video' ? 'mp4,webm' : 'jpg,png,webp,avif',
            folder: slot.folder,
            public_id: publicId.slice(slot.folder.length + 1),
            tags: `slot:${key},mime:${mime}`,
            timestamp: '1800000000',
            signature: 'f'.repeat(40),
          },
        },
      },
    });
  });
  await page.route('**/api/admin/slots/**', async (route) => {
    const request = route.request();
    const key = decodeURIComponent(new URL(request.url()).pathname.split('/').filter(Boolean).pop());
    const slot = SLOT_MAP[key];
    if (request.method() === 'PUT') {
      const body = request.postDataJSON();
      control.uploads.push({ key, body });
      if (control.failNextPut) {
        const failure = control.failNextPut;
        control.failNextPut = null;
        return route.fulfill({
          status: failure.status,
          json: { error: failure.message, code: failure.code },
        });
      }
      const entry = {
        publicId: body.publicId,
        version: body.version,
        resourceType: slot.kind,
        format: slot.kind === 'video' ? 'mp4' : 'webp',
        bytes: 300_000,
        width: slot.kind === 'video' ? 1920 : 1600,
        height: slot.kind === 'video' ? 1080 : 1066,
        credit: 'Owner-supplied / AI-generated media (admin-managed)',
      };
      state.draft.slots[key] = entry;
      state.dirty = true;
      state.previews[key] = { slot: key, kind: slot.kind, src: previewSrcFor(slot, entry) };
      return route.fulfill({
        json: { draft: state.draft, dirty: state.dirty, slot: entry, preview: state.previews[key] },
      });
    }
    if (request.method() === 'DELETE') {
      state.draft.slots[key] = structuredClone(state.published.slots[key]);
      delete state.previews[key];
      state.dirty = JSON.stringify(state.draft) !== JSON.stringify(state.published);
      return route.fulfill({
        json: { draft: state.draft, dirty: state.dirty, slot: state.draft.slots[key], preview: null },
      });
    }
    return route.fulfill({ status: 405, json: { error: 'Method not allowed' } });
  });

  return { state, control };
}

async function uploadFile(page, card, { name, mimeType, buffer }) {
  await card.locator('input[type="file"]').setInputFiles({ name, mimeType, buffer });
  await card.getByRole('button', { name: 'Upload', exact: true }).click();
}

test.describe('admin draft previews (mocked API + Cloudinary)', () => {
  test('shows a verified draft image preview immediately after upload and after reopening', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message || String(error)));
    const { state } = await mockAdmin(page);
    await page.goto('/admin/');

    const card = page.locator('article.slot[data-slot="duo.left.photo"]');
    await expect(card.locator('.chip')).toHaveText('Seed');
    await expect(card.locator('img.slot-preview')).toHaveAttribute('src', /^\/media\/photos\//);

    await uploadFile(page, card, { name: 'replace.webp', mimeType: 'image/webp', buffer: Buffer.from('webp-bytes') });
    await expect(page.locator('.toast')).toContainText('Upload saved. Click Publish at the top to make it live.');

    const previewPattern =
      /^https:\/\/res\.cloudinary\.com\/demo-cloud\/image\/upload\/c_limit,w_640,q_auto,f_webp,fl_strip_profile\/v7\/side-b-club\/slots\/duo-left-photo-/;
    await expect(card.locator('img.slot-preview')).toHaveAttribute('src', previewPattern);
    await expect(card.locator('.chip')).toHaveText('Not live yet');
    await expect(card.locator('.slot-pending-note')).toHaveText('Uploaded — click Publish at the top to make it live.');
    await expect(card.locator('.slot-meta')).toContainText('not published yet');
    await expect
      .poll(() => card.locator('img.slot-preview').evaluate((img) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    await expect(page.locator('.status')).toContainText('Unpublished changes');
    // One centralised Publish button only, at the top; no per-slot publish buttons.
    await expect(page.getByRole('button', { name: 'Publish', exact: true })).toHaveCount(1);
    await expect(page.locator('.slot button', { hasText: /publish/i })).toHaveCount(0);

    // Only the chosen slot's draft changed; published content is still the seed.
    expect(state.dirty).toBe(true);
    expect(state.draft.slots['duo.left.photo'].publicId).toMatch(/^side-b-club\/slots\/duo-left-photo-/);
    expect(state.published.slots['duo.left.photo'].publicId).toBeNull();
    expect(state.draft.slots['hero.poster.desktop']).toEqual(state.published.slots['hero.poster.desktop']);

    // Reopening the admin before publishing restores the draft preview from the server.
    await page.reload();
    const reopened = page.locator('article.slot[data-slot="duo.left.photo"]');
    await expect(reopened.locator('img.slot-preview')).toHaveAttribute('src', previewPattern);
    await expect(reopened.locator('.chip')).toHaveText('Not live yet');
    await expect(reopened.locator('.slot-pending-note')).toContainText('click Publish at the top');
    await expect(reopened.locator('.slot-meta')).toContainText('not published yet');

    // Reset returns the card to its seed preview and clears the draft change.
    page.once('dialog', (dialog) => dialog.accept());
    await reopened.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(reopened.locator('.chip')).toHaveText('Seed');
    await expect(reopened.locator('img.slot-preview')).toHaveAttribute('src', /^\/media\/photos\//);
    await expect(reopened.locator('.slot-pending-note')).toHaveCount(0);
    await expect(page.locator('.status')).toContainText('everything is published');
    expect(state.dirty).toBe(false);
    expect(state.previews).toEqual({});
    expect(pageErrors).toEqual([]);
  });

  test('shows a local preview of the chosen file before upload, then the verified preview', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message || String(error)));
    const { state } = await mockAdmin(page);
    await page.goto('/admin/');

    const card = page.locator('article.slot[data-slot="duo.left.photo"]');
    await expect(card.locator('.chip')).toHaveText('Seed');

    // Choosing a file previews it straight away using a local blob: URL.
    await card
      .locator('input[type="file"]')
      .setInputFiles({ name: 'chosen.png', mimeType: 'image/png', buffer: PIXEL_PNG });
    await expect(card.locator('img.slot-preview')).toHaveAttribute('src', /^blob:/);
    await expect(card.locator('img.slot-preview')).toHaveClass(/slot-preview--local/);
    await expect(card.locator('.slot-local-note')).toContainText('chosen.png');
    await expect(card.locator('.slot-local-note')).toContainText('not uploaded yet');
    await expect
      .poll(() => card.locator('img.slot-preview').evaluate((img) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    // Still only a local visual: nothing is in the draft and the chip stays Seed.
    await expect(card.locator('.chip')).toHaveText('Seed');
    expect(state.draft.slots['duo.left.photo'].publicId).toBeNull();
    expect(state.previews).toEqual({});

    // Upload replaces the local preview with the server-verified one.
    await card.getByRole('button', { name: 'Upload', exact: true }).click();
    await expect(page.locator('.toast')).toContainText('Upload saved. Click Publish at the top to make it live.');
    await expect(card.locator('img.slot-preview')).toHaveAttribute(
      'src',
      /^https:\/\/res\.cloudinary\.com\/demo-cloud\/image\/upload\//,
    );
    await expect(card.locator('img.slot-preview')).not.toHaveClass(/slot-preview--local/);
    await expect(card.locator('.slot-local-note')).toHaveCount(0);
    await expect(card.locator('.chip')).toHaveText('Not live yet');
    expect(pageErrors).toEqual([]);
  });

  test('shows a poster preview for a verified draft video upload', async ({ page }) => {
    const { state } = await mockAdmin(page);
    await page.goto('/admin/');

    const card = page.locator('article.slot[data-slot="hero.video.desktop"]');
    await expect(card.locator('.chip')).toHaveText('Seed');
    await uploadFile(page, card, { name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.from('mp4-bytes') });

    const posterPattern =
      /^https:\/\/res\.cloudinary\.com\/demo-cloud\/video\/upload\/c_limit,w_640,q_auto,f_webp,so_0\/v7\/side-b-club\/slots\/hero-video-desktop-[a-z0-9]+\.webp$/;
    await expect(card.locator('img.slot-preview')).toHaveAttribute('src', posterPattern);
    await expect(card.locator('.chip')).toHaveText('Not live yet');
    await expect(card.locator('.slot-pending-note')).toBeVisible();
    await expect(card.locator('.slot-meta')).toContainText('not published yet');
    await expect
      .poll(() => card.locator('img.slot-preview').evaluate((img) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    expect(state.draft.slots['hero.video.desktop'].resourceType).toBe('video');
    expect(state.published.slots['hero.video.desktop'].publicId).toBeNull();

    await page.reload();
    const reopened = page.locator('article.slot[data-slot="hero.video.desktop"]');
    await expect(reopened.locator('img.slot-preview')).toHaveAttribute('src', posterPattern);
    await expect(reopened.locator('.chip')).toHaveText('Not live yet');
  });

  test('a failed upload keeps the previous preview and does not mutate the draft', async ({ page }) => {
    const { state, control } = await mockAdmin(page);
    await page.goto('/admin/');

    const card = page.locator('article.slot[data-slot="duo.left.photo"]');
    const seedPreview = await card.locator('img.slot-preview').getAttribute('src');
    const seedDraft = JSON.stringify(state.draft.slots['duo.left.photo']);

    // First attempt fails server-side verification while the draft is still seed.
    control.failNextPut = {
      status: 413,
      message: 'File is too large for this slot (limit 10 MB)',
      code: 'too_large',
    };
    await uploadFile(page, card, { name: 'bad.webp', mimeType: 'image/webp', buffer: Buffer.from('bad-bytes') });
    await expect(page.locator('.toast.error')).toContainText('File is too large');
    // The local pre-upload visual and the pending note are rolled back.
    await expect(card.locator('img.slot-preview')).toHaveAttribute('src', seedPreview);
    await expect(card.locator('.slot-local-note')).toHaveCount(0);
    await expect(card.locator('.chip')).toHaveText('Seed');
    await expect(card.locator('.slot-pending-note')).toHaveCount(0);
    expect(JSON.stringify(state.draft.slots['duo.left.photo'])).toBe(seedDraft);
    expect(state.dirty).toBe(false);

    // A verified upload succeeds and becomes the draft preview.
    await uploadFile(page, card, { name: 'good.webp', mimeType: 'image/webp', buffer: Buffer.from('good-bytes') });
    await expect(card.locator('.chip')).toHaveText('Not live yet');
    const draftPreview = await card.locator('img.slot-preview').getAttribute('src');
    expect(draftPreview).toMatch(/^https:\/\/res\.cloudinary\.com\//);
    const draftAfterSuccess = JSON.stringify(state.draft.slots['duo.left.photo']);

    // A later replacement that fails verification keeps the earlier draft preview and value.
    control.failNextPut = {
      status: 502,
      message: 'Could not verify the upload with Cloudinary',
      code: 'verify_failed',
    };
    await uploadFile(page, card, { name: 'worse.webp', mimeType: 'image/webp', buffer: Buffer.from('worse-bytes') });
    await expect(page.locator('.toast.error')).toContainText('Could not verify the upload with Cloudinary');
    await expect(card.locator('img.slot-preview')).toHaveAttribute('src', draftPreview);
    await expect(card.locator('.slot-local-note')).toHaveCount(0);
    await expect(card.locator('.chip')).toHaveText('Not live yet');
    await expect(card.locator('.slot-pending-note')).toBeVisible();
    expect(JSON.stringify(state.draft.slots['duo.left.photo'])).toBe(draftAfterSuccess);
    expect(state.previews['duo.left.photo'].src).toBe(draftPreview);
  });
});
