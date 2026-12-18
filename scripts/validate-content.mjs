/* SIDE B CLUB - content and media registry validation (scripts/validate-content.mjs).
   Run by `npm run check` and by CI before every build. It fails (exit 1) on any
   inconsistency between:
     - content/content.seed.json      (committed source of truth for text + slots)
     - content/media.seed.json        (committed credit list for seed media)
     - src/config/slots.js            (the slot registry)
     - src/data/catalogue.js          (product ids and colourways)
     - public/media/*                 (seed files and their original photos)
     - MEDIA-CREDITS.md               (human credit list, checked for seed names)

   It never touches Redis, Cloudinary or the network. */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContentSchema, SlotEntrySchema, parseWith, MAX_PRODUCTS } from '../shared/schema.js';
import { SLOTS, SLOT_KEYS, SLOT_MAP, ALLOWED_FORMATS, VIDEO_POSTER_SLOT, altForSlot } from '../src/config/slots.js';
import { PRODUCT_IDS, COLOURWAYS, productSlotKeys, mainPhotoKey } from '../src/data/catalogue.js';
import { isTodoValue, site } from '../src/config/site.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const warnings = [];
const fail = (message) => errors.push(message);
const warn = (message) => warnings.push(message);

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const sizeOf = (rel) => fs.statSync(path.join(ROOT, rel)).size;

/* ------------------------------------------------------------- slot registry */

function checkRegistry() {
  const seen = new Set();
  for (const slot of SLOTS) {
    const key = slot.key;
    if (seen.has(key)) fail(`slots: duplicate key "${key}"`);
    seen.add(key);

    if (!slot.label || !slot.where) fail(`slots: "${key}" needs a label and a where description`);
    if (!['image', 'video'].includes(slot.kind)) fail(`slots: "${key}" has an unknown kind "${slot.kind}"`);
    if (!(slot.aspect > 0)) fail(`slots: "${key}" has no valid aspect ratio`);
    if (slot.kind === 'image') {
      if (!Array.isArray(slot.widths) || slot.widths.length === 0) {
        fail(`slots: "${key}" needs at least one rendition width`);
      } else if (slot.widths.some((w, i) => !Number.isInteger(w) || w <= 0 || (i > 0 && w <= slot.widths[i - 1]))) {
        fail(`slots: "${key}" widths must be positive integers in ascending order`);
      }
    } else if (!Array.isArray(slot.widths) || slot.widths.length !== 0) {
      fail(`slots: "${key}" is a video; widths must be an empty array (videos use renderWidth)`);
    }
    if (!(slot.minWidth > 0) || !(slot.maxBytes > 0)) fail(`slots: "${key}" needs minWidth and maxBytes`);
    if (slot.kind === 'image' && !(slot.targetBytes > 0 && slot.targetBytes <= slot.maxBytes)) {
      fail(`slots: "${key}" targetBytes must be > 0 and <= maxBytes`);
    }
    if (!slot.seedPath || !exists(path.join('public', slot.seedPath))) {
      fail(`slots: "${key}" seed file is missing at public/${slot.seedPath}`);
    }
    if (!(slot.seedWidth > 0 && slot.seedHeight > 0)) fail(`slots: "${key}" needs seed dimensions`);
    if (slot.seedWidth > 0 && slot.seedHeight > 0) {
      const drift = Math.abs(slot.seedWidth / slot.seedHeight - slot.aspect) / slot.aspect;
      if (drift > 0.02) {
        fail(
          `slots: "${key}" aspect ${slot.aspect.toFixed(3)} does not match its seed ${slot.seedWidth}x${slot.seedHeight}`,
        );
      }
    }
    if (slot.kind === 'video' && !(slot.renderWidth > 0)) fail(`slots: "${key}" is a video and needs renderWidth`);
    if (slot.kind === 'image' && slot.renderWidth !== null)
      fail(`slots: "${key}" is an image; renderWidth must be null`);

    const hasAlt = typeof slot.alt === 'string' && slot.alt.trim().length > 0;
    if (!hasAlt) fail(`slots: "${key}" needs an alt description (fixed text, or fallback for productAlt slots)`);
    if (hasAlt && (slot.alt.length < 12 || slot.alt.length > 220)) {
      fail(`slots: "${key}" alt should be 12-220 characters (got ${slot.alt.length})`);
    }
    if (slot.productAlt) {
      if (!slot.productId || !PRODUCT_IDS.includes(slot.productId)) {
        fail(`slots: "${key}" productAlt must reference a known product id (got "${slot.productId}")`);
      }
      if (slot.productId && key.split('.')[1] !== slot.productId) {
        fail(`slots: "${key}" product id "${slot.productId}" does not match the key`);
      }
    }
    if (key.startsWith('product.') && !slot.productAlt) {
      fail(`slots: "${key}" is a product slot and must set productAlt: true`);
    }
    if (!key.startsWith('product.') && slot.productAlt) {
      fail(`slots: "${key}" sets productAlt but is not a product slot`);
    }
  }

  for (const entry of Object.entries(VIDEO_POSTER_SLOT)) {
    const [videoKey, posterKey] = entry;
    if (!SLOT_MAP[videoKey] || SLOT_MAP[videoKey].kind !== 'video')
      fail(`slots: VIDEO_POSTER_SLOT "${videoKey}" is not a video slot`);
    if (!SLOT_MAP[posterKey] || SLOT_MAP[posterKey].kind !== 'image')
      fail(`slots: VIDEO_POSTER_SLOT "${posterKey}" is not an image slot`);
  }
  for (const slot of SLOTS) {
    if (slot.kind !== 'video') continue;
    const posterKey = VIDEO_POSTER_SLOT[slot.key];
    if (!posterKey) {
      warn(`slots: video "${slot.key}" has no poster slot mapping; the site will use the seed video itself`);
    } else if (slot.seedPath === SLOT_MAP[posterKey].seedPath) {
      fail(`slots: video "${slot.key}" and its poster "${posterKey}" share the same seed file`);
    }
  }

  // Product coverage against the catalogue: every product slot must belong to
  // a known product and every product/colourway must have its slot.
  for (const id of PRODUCT_IDS) {
    for (const key of productSlotKeys(id)) {
      if (!SLOT_MAP[key]) fail(`catalogue: product "${id}" has no media slot "${key}"`);
    }
  }
  for (const slot of SLOTS) {
    if (!slot.productAlt) continue;
    const known =
      productSlotKeys(slot.productId).includes(slot.key) ||
      (COLOURWAYS[slot.productId] || []).some((colour) => colour.key === slot.key);
    if (!known) fail(`slots: "${slot.key}" is not declared in the catalogue for product "${slot.productId}"`);
  }
  for (const [id, colours] of Object.entries(COLOURWAYS)) {
    if (!PRODUCT_IDS.includes(id)) fail(`catalogue: colourways declared for unknown product "${id}"`);
    for (const colour of colours) {
      if (!SLOT_MAP[colour.key]) fail(`catalogue: colourway "${colour.key}" has no media slot`);
      const slot = SLOT_MAP[colour.key];
      if (slot && !slot.label.includes(colour.name)) {
        warn(`catalogue: colourway "${colour.key}" name "${colour.name}" is not mentioned in its slot label`);
      }
    }
  }
}

/* -------------------------------------------------------------- seed content */

function checkSeedContent(seed) {
  const result = parseWith(ContentSchema, seed);
  if (!result.ok) {
    for (const line of result.errors) fail(`content.seed.json: ${line}`);
    return null;
  }
  const content = result.data;

  if (content.products.length > MAX_PRODUCTS) {
    fail(`content.seed.json: ${content.products.length} products exceeds the admin limit of ${MAX_PRODUCTS}`);
  }
  const ids = content.products.map((p) => p.id);
  if (ids.length !== PRODUCT_IDS.length || PRODUCT_IDS.some((id, i) => ids[i] !== id)) {
    fail(
      `content.seed.json: product ids/order must match PRODUCT_IDS exactly.\n  seed:      ${ids.join(', ')}\n  catalogue: ${PRODUCT_IDS.join(', ')}`,
    );
  }
  const names = content.products.map((p) => p.name.toLowerCase());
  if (new Set(names).size !== names.length) fail('content.seed.json: product names must be unique');
  for (const p of content.products) {
    if (/[<>]/.test(p.name)) fail(`content.seed.json: product "${p.id}" name contains markup characters`);
  }

  const slotKeys = Object.keys(content.slots);
  const missing = SLOT_KEYS.filter((key) => !slotKeys.includes(key));
  const extra = slotKeys.filter((key) => !SLOT_MAP[key]);
  if (missing.length) fail(`content.seed.json: missing slot entries: ${missing.join(', ')}`);
  if (extra.length) fail(`content.seed.json: unknown slot entries: ${extra.join(', ')}`);

  for (const [key, value] of Object.entries(content.slots)) {
    const slot = SLOT_MAP[key];
    if (!slot) continue;
    const parsed = SlotEntrySchema.safeParse(value);
    if (!parsed.success) {
      fail(`content.seed.json: slot "${key}" failed schema validation`);
      continue;
    }
    if (value.resourceType !== slot.kind) {
      fail(`content.seed.json: slot "${key}" resourceType "${value.resourceType}" must be "${slot.kind}"`);
    }
    const formats = ALLOWED_FORMATS[slot.kind].split(',');
    if (!formats.includes(value.format)) {
      fail(`content.seed.json: slot "${key}" format "${value.format}" is not one of ${formats.join(', ')}`);
    }
    if (value.publicId !== null) {
      warn(
        `content.seed.json: slot "${key}" points at a Cloudinary public id; the committed seed should use seed assets`,
      );
    }
    if (value.bytes > slot.maxBytes) {
      fail(`content.seed.json: slot "${key}" seed bytes ${value.bytes} exceed the slot limit ${slot.maxBytes}`);
    }
    if (slot.kind === 'image' && (value.width > slot.seedWidth || value.width < slot.widths[0])) {
      fail(`content.seed.json: slot "${key}" seed width ${value.width} is outside ${slot.widths[0]}-${slot.seedWidth}`);
    }
    if (value.width !== slot.seedWidth || value.height !== slot.seedHeight) {
      fail(
        `content.seed.json: slot "${key}" dimensions ${value.width}x${value.height} do not match the registry seed ${slot.seedWidth}x${slot.seedHeight}`,
      );
    }
    if (slot.kind === 'video' && value.width < slot.minWidth) {
      fail(`content.seed.json: slot "${key}" seed width ${value.width} is below the slot minimum ${slot.minWidth}`);
    }
    if (!value.credit) fail(`content.seed.json: slot "${key}" needs a credit line`);
  }

  // Alt text must never be blank for any slot (product slots derive it from seed names).
  for (const p of content.products) {
    if (!altForSlot(mainPhotoKey(p.id), { productName: p.name })) {
      fail(`content.seed.json: no alt can be derived for product "${p.id}"`);
    }
    for (const key of productSlotKeys(p.id)) {
      if (!altForSlot(key, { productName: p.name, colourName: 'Colour' }).startsWith(p.name)) {
        fail(`content.seed.json: alt for "${key}" is not derived from the product name`);
      }
    }
  }
  return content;
}

/* -------------------------------------------------------------- seed credits */

function checkSeedMedia(media, content) {
  if (!media || typeof media !== 'object') {
    fail('media.seed.json: not an object');
    return;
  }
  const photos = media.photos || {};
  const videos = media.videos || {};
  for (const [groupName, group] of [
    ['photos', photos],
    ['videos', videos],
  ]) {
    for (const [rel, info] of Object.entries(group)) {
      if (!exists(path.join('public', rel)))
        fail(`media.seed.json: ${groupName} entry "${rel}" does not exist in public/`);
      if (!info || info.source !== 'Pexels') fail(`media.seed.json: "${rel}" must record its Pexels source`);
      if (!info.sourceId || !/^\d+$/.test(String(info.sourceId)))
        fail(`media.seed.json: "${rel}" needs a numeric sourceId`);
      if (!/^https:\/\/www\.pexels\.com\/photo\/\d+\/$/.test(info.url || '')) {
        fail(`media.seed.json: "${rel}" url must be an https://www.pexels.com/photo/<id>/ link`);
      }
      if (info.url && !info.url.includes(`/${info.sourceId}/`)) {
        fail(`media.seed.json: "${rel}" url does not match its sourceId ${info.sourceId}`);
      }
    }
  }
  for (const slot of SLOTS) {
    if (slot.seedPath.startsWith('media/videos/')) {
      if (!videos[slot.seedPath]) fail(`media.seed.json: no credit entry for video ${slot.seedPath}`);
    } else if (!photos[slot.seedPath] && !(slot.seedPath in (media.derived || {}))) {
      fail(`media.seed.json: no credit entry (or derived note) for image ${slot.seedPath}`);
    }
  }

  // Derived files (e.g. the social share crop) must exist and name a credited source id.
  const creditedIds = new Set(
    [...Object.values(photos), ...Object.values(videos)].map((info) => String(info?.sourceId || '')),
  );
  for (const [rel, source] of Object.entries(media.derived || {})) {
    if (!exists(path.join('public', rel))) fail(`media.seed.json: derived entry "${rel}" does not exist in public/`);
    const ids = String(source).match(/\b\d{5,}\b/g) || [];
    if (!ids.length) {
      fail(`media.seed.json: derived entry "${rel}" must name the Pexels source id it was made from`);
    }
    for (const id of ids) {
      if (!creditedIds.has(id)) fail(`media.seed.json: derived entry "${rel}" cites uncredited source id ${id}`);
    }
  }

  // Original photos: every photo slot with a .jpg seed keeps its original next to the WebP renditions.
  for (const slot of SLOTS) {
    if (!slot.seedPath.startsWith('media/photos/')) continue;
    if (slot.seedPath.endsWith('.jpg')) {
      for (const width of slot.widths) {
        const rendition = slot.seedPath.replace(/\.jpg$/, `-${width}.webp`);
        if (!exists(path.join('public', rendition))) fail(`media: missing seed rendition public/${rendition}`);
      }
    }
  }

  // MEDIA-CREDITS.md must list every seed's source id it claims to credit.
  const creditsFile = path.join(ROOT, 'MEDIA-CREDITS.md');
  if (!fs.existsSync(creditsFile)) {
    fail('MEDIA-CREDITS.md is missing');
  } else {
    const credits = fs.readFileSync(creditsFile, 'utf8');
    for (const [rel, info] of Object.entries(photos)) {
      const file = path.basename(rel);
      if (!credits.includes(file)) fail(`MEDIA-CREDITS.md does not mention seed photo "${file}"`);
      if (!credits.includes(String(info.sourceId)))
        warn(`MEDIA-CREDITS.md does not mention source id ${info.sourceId} for "${file}"`);
    }
    for (const rel of Object.keys(videos)) {
      const file = path.basename(rel);
      if (!credits.includes(file)) fail(`MEDIA-CREDITS.md does not mention seed video "${file}"`);
    }
  }

  // Seed byte sizes recorded in the content should be plausible against the actual files.
  for (const slot of SLOTS) {
    const value = content?.slots?.[slot.key];
    if (!value) continue;
    const onDisk = sizeOf(path.join('public', slot.seedPath));
    if (value.bytes <= 0) fail(`content.seed.json: slot "${slot.key}" has no byte size`);
    if (slot.seedPath.endsWith('.webp') && value.bytes !== onDisk) {
      warn(`content.seed.json: slot "${slot.key}" records ${value.bytes} bytes but the seed file is ${onDisk} bytes`);
    }
  }
}

/* ---------------------------------------------------------------- static refs */

function checkStaticReferences() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  for (const ref of [
    'manifest.webmanifest',
    'icons/icon-192.png',
    'fonts/roboto-flex-latin-var.woff2',
    'noscript.css',
  ]) {
    if (!html.includes(ref)) fail(`index.html: expected a reference to "${ref}"`);
    if (!exists(path.join('public', ref))) fail(`index.html references public/${ref} which does not exist`);
  }
  if (!exists('public/media/share/og-cover.jpg')) fail('public/media/share/og-cover.jpg is missing');
  if (!/name="author" content="Datta13"/.test(html))
    fail('index.html: <meta name="author" content="Datta13"> is missing');
  if (!html.includes('rel="canonical"')) fail('index.html: canonical link is missing');
  if (!html.includes('property="og:image"')) fail('index.html: og:image is missing');

  // Inline script/style must not appear in the public page (CSP default-src 'self').
  if (/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i.test(html))
    fail('index.html: inline <script> found; CSP forbids it');
  if (/<style[\s>]/i.test(html)) fail('index.html: inline <style> block found; keep CSS in files');
  if (/\sstyle="/i.test(html)) fail('index.html: inline style="" attribute found');
  if (/\son[a-z]+="/i.test(html)) fail('index.html: inline on* handler attribute found');

  if (isTodoValue(site.developer.url)) warn('site.developer.url is still a TODO; the footer credit ships unlinked');
  if (isTodoValue(site.siteUrl)) warn('site.siteUrl is still a TODO; canonical/og:url point at a guess');
  if (!/^https:\/\//.test(site.siteUrl)) fail('site.siteUrl must be an https URL');
}

/* ----------------------------------------------------------------------- run */

function main() {
  checkRegistry();
  const seed = readJson('content/content.seed.json');
  const content = checkSeedContent(seed);
  const media = readJson('content/media.seed.json');
  checkSeedMedia(media, content);
  checkStaticReferences();

  for (const line of warnings) console.warn(`[validate-content] warn: ${line}`);
  if (errors.length) {
    console.error(`[validate-content] FAILED with ${errors.length} error(s):`);
    for (const line of errors) console.error(`  - ${line}`);
    process.exit(1);
  }
  console.log(
    `[validate-content] ok: ${content?.products.length ?? 0} products, ${SLOTS.length} slots, ${Object.keys(media.photos || {}).length} photos, ${Object.keys(media.videos || {}).length} videos (${warnings.length} warning${warnings.length === 1 ? '' : 's'})`,
  );
}

main();
