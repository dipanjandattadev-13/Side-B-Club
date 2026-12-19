import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SLOTS, SLOT_MAP, VIDEO_POSTER_SLOT } from '../../src/config/slots.js';

/* Simplified admin media workflow with a mocked admin API and mocked
   Cloudinary. No real Redis, Cloudinary or GitHub credentials are involved:
   these tests prove the admin is only fixed-slot uploads - a verified upload
   goes live immediately, the replaced file is reported as deleted, and there
   are no draft, publish, reset, revision or rollback controls. */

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
  const state = { published, previews: {} };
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
        published: state.published,
        seedVersion: seedDoc().version,
        registry,
        previews: state.previews,
        limits: { editPerMinute: 60, signUploadPerMinute: 10 },
      },
    }),
  );
  await page.route('**/api/admin/sign-upload', async (route) => {
    const { slot: key, mime } = route.request().postDataJSON();
    const slot = SLOT_MAP[key];
    uploadCounter += 1;
    const publicId = `${slot.folder}/${key.replace(/[^a-z0-9]+/g, '-')}-${String(uploadCounter).padStart(4, '0')}abcd`;
    const version = 7 + uploadCounter;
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
      const replaced = Boolean(state.published.slots[key]?.publicId);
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
      // Live immediately: the published document is updated by the upload.
      state.published = {
        ...state.published,
        version: state.published.version + 1,
        slots: { ...state.published.slots, [key]: entry },
      };
      state.previews[key] = { slot: key, kind: slot.kind, src: previewSrcFor(slot, entry) };
      return route.fulfill({
        json: {
          content: state.published,
          slot: entry,
          preview: state.previews[key],
          deleted: replaced ? 1 : 0,
        },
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

test.describe('admin media uploads (mocked API + Cloudinary)', () => {
  test('upload goes live immediately, replaces the old file and offers no draft/reset/rollback controls', async ({
    page,
  }) => {
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message || String(error)));
    const { state } = await mockAdmin(page);
    await page.goto('/admin/');

    // Simplified CMS: fixed slots only - no products table, publish bar,
    // reset buttons, revisions list or audit log.
    await expect(page.locator('h2')).toHaveText(['Media slots (31)']);
    await expect(page.getByRole('button', { name: /Publish|Discard|Reset|Restore/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Upload', exact: true })).toHaveCount(31);
    await expect(page.locator('#productRows, .publish-bar, .rev-list, .audit-list')).toHaveCount(0);

    const card = page.locator('article.slot[data-slot="duo.left.photo"]');
    await expect(card.locator('.chip')).toHaveText('Built-in');
    await expect(card.locator('img.slot-preview')).toHaveAttribute('src', /^\/media\/photos\//);

    await uploadFile(page, card, { name: 'replace.webp', mimeType: 'image/webp', buffer: Buffer.from('webp-bytes') });
    await expect(page.locator('.toast')).toContainText('Uploaded — live now.');

    const previewPattern =
      /^https:\/\/res\.cloudinary\.com\/demo-cloud\/image\/upload\/c_limit,w_640,q_auto,f_webp,fl_strip_profile\/v\d+\/side-b-club\/slots\/duo-left-photo-/;
    await expect(card.locator('.chip')).toHaveText('Uploaded');
    await expect(card.locator('img.slot-preview')).toHaveAttribute('src', previewPattern);
    await expect
      .poll(() => card.locator('img.slot-preview').evaluate((img) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    // The change is already in the live published document - no publish step.
    expect(state.published.version).toBe(seedDoc().version + 1);
    expect(state.published.slots['duo.left.photo'].publicId).toMatch(/^side-b-club\/slots\/duo-left-photo-/);
    const firstSrc = await card.locator('img.slot-preview').getAttribute('src');

    // Reopening shows the live upload straight from the server.
    await page.reload();
    const reopened = page.locator('article.slot[data-slot="duo.left.photo"]');
    await expect(reopened.locator('.chip')).toHaveText('Uploaded');
    await expect(reopened.locator('img.slot-preview')).toHaveAttribute('src', firstSrc);

    // Uploading over it replaces the live file and the old one is deleted.
    await uploadFile(page, reopened, {
      name: 'replace-again.webp',
      mimeType: 'image/webp',
      buffer: Buffer.from('webp-bytes-2'),
    });
    await expect(page.locator('.toast')).toContainText(
      'Replaced — live now. The old file was deleted from Cloudinary.',
    );
    const secondSrc = await reopened.locator('img.slot-preview').getAttribute('src');
    expect(secondSrc).not.toBe(firstSrc);
    expect(state.published.version).toBe(seedDoc().version + 2);
    expect(pageErrors).toEqual([]);
  });

  test('shows a local preview of the chosen file before upload, then the verified live preview', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message || String(error)));
    const { state } = await mockAdmin(page);
    await page.goto('/admin/');

    const card = page.locator('article.slot[data-slot="duo.left.photo"]');
    await expect(card.locator('.chip')).toHaveText('Built-in');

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
    // Still only a local visual: the live slot is untouched.
    await expect(card.locator('.chip')).toHaveText('Built-in');
    expect(state.published.slots['duo.left.photo'].publicId).toBeNull();

    // Upload replaces the local preview with the verified live one.
    await card.getByRole('button', { name: 'Upload', exact: true }).click();
    await expect(page.locator('.toast')).toContainText('Uploaded — live now.');
    await expect(card.locator('img.slot-preview')).toHaveAttribute(
      'src',
      /^https:\/\/res\.cloudinary\.com\/demo-cloud\/image\/upload\//,
    );
    await expect(card.locator('img.slot-preview')).not.toHaveClass(/slot-preview--local/);
    await expect(card.locator('.slot-local-note')).toHaveCount(0);
    await expect(card.locator('.chip')).toHaveText('Uploaded');
    expect(pageErrors).toEqual([]);
  });

  test('shows a poster preview for a verified video upload and keeps it after reopening', async ({ page }) => {
    const { state } = await mockAdmin(page);
    await page.goto('/admin/');

    const card = page.locator('article.slot[data-slot="hero.video.desktop"]');
    await expect(card.locator('.chip')).toHaveText('Built-in');
    await uploadFile(page, card, { name: 'clip.mp4', mimeType: 'video/mp4', buffer: Buffer.from('mp4-bytes') });

    const posterPattern =
      /^https:\/\/res\.cloudinary\.com\/demo-cloud\/video\/upload\/c_limit,w_640,q_auto,f_webp,so_0\/v\d+\/side-b-club\/slots\/hero-video-desktop-[a-z0-9]+\.webp$/;
    await expect(card.locator('.chip')).toHaveText('Uploaded');
    await expect(card.locator('img.slot-preview')).toHaveAttribute('src', posterPattern);
    await expect
      .poll(() => card.locator('img.slot-preview').evaluate((img) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    expect(state.published.slots['hero.video.desktop'].resourceType).toBe('video');
    expect(state.published.slots['hero.video.desktop'].publicId).toMatch(/^side-b-club\/slots\/hero-video-desktop-/);

    await page.reload();
    const reopened = page.locator('article.slot[data-slot="hero.video.desktop"]');
    await expect(reopened.locator('img.slot-preview')).toHaveAttribute('src', posterPattern);
    await expect(reopened.locator('.chip')).toHaveText('Uploaded');
  });

  test('a failed upload keeps the live preview and does not change the published slot', async ({ page }) => {
    const { state, control } = await mockAdmin(page);
    await page.goto('/admin/');

    const card = page.locator('article.slot[data-slot="duo.left.photo"]');
    const seedPreview = await card.locator('img.slot-preview').getAttribute('src');
    const seedSlot = JSON.stringify(state.published.slots['duo.left.photo']);

    // First attempt fails server-side verification while the slot is built-in.
    control.failNextPut = {
      status: 413,
      message: 'File is too large for this slot (limit 10 MB)',
      code: 'too_large',
    };
    await uploadFile(page, card, { name: 'bad.webp', mimeType: 'image/webp', buffer: Buffer.from('bad-bytes') });
    await expect(page.locator('.toast.error')).toContainText('File is too large');
    await expect(card.locator('img.slot-preview')).toHaveAttribute('src', seedPreview);
    await expect(card.locator('.slot-local-note')).toHaveCount(0);
    await expect(card.locator('.chip')).toHaveText('Built-in');
    expect(JSON.stringify(state.published.slots['duo.left.photo'])).toBe(seedSlot);
    expect(state.published.version).toBe(seedDoc().version);

    // A verified upload succeeds and is live immediately.
    await uploadFile(page, card, { name: 'good.webp', mimeType: 'image/webp', buffer: Buffer.from('good-bytes') });
    await expect(card.locator('.chip')).toHaveText('Uploaded');
    const livePreview = await card.locator('img.slot-preview').getAttribute('src');
    expect(livePreview).toMatch(/^https:\/\/res\.cloudinary\.com\//);
    const liveSlot = JSON.stringify(state.published.slots['duo.left.photo']);

    // A later replacement that fails verification keeps the earlier live file.
    control.failNextPut = {
      status: 502,
      message: 'Could not verify the upload with Cloudinary',
      code: 'verify_failed',
    };
    await uploadFile(page, card, { name: 'worse.webp', mimeType: 'image/webp', buffer: Buffer.from('worse-bytes') });
    await expect(page.locator('.toast.error')).toContainText('Could not verify the upload with Cloudinary');
    await expect(card.locator('img.slot-preview')).toHaveAttribute('src', livePreview);
    await expect(card.locator('.slot-local-note')).toHaveCount(0);
    await expect(card.locator('.chip')).toHaveText('Uploaded');
    expect(JSON.stringify(state.published.slots['duo.left.photo'])).toBe(liveSlot);
  });
});
