import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  SLOTS,
  SLOT_KEYS,
  SLOT_MAP,
  VIDEO_POSTER_SLOT,
  ALLOWED_FORMATS,
  ALLOWED_MIME,
  altForSlot,
  aspectDrift,
  fitsUploadLimit,
  getSlot,
} from '../../src/config/slots.js';
import { PRODUCT_IDS, COLOURWAYS, mainPhotoKey, productSlotKeys, buildProducts } from '../../src/data/catalogue.js';
import { createMediaLookup, seedEntry, srcsetFor } from '../../src/lib/media.js';
import { mergeProducts } from '../../src/data/site-data.js';
import { normaliseContent, seedContent, validateContent } from '../../server/content-store.js';
import seed from '../../content/content.seed.json' with { type: 'json' };

const root = resolve(import.meta.dirname, '../..');

describe('slot registry', () => {
  it('has unique, well-formed keys and freezes every entry', () => {
    expect(SLOTS.length).toBeGreaterThanOrEqual(30);
    expect(new Set(SLOT_KEYS).size).toBe(SLOT_KEYS.length);
    for (const slot of SLOTS) {
      expect(slot.key, slot.key).toMatch(/^[a-z0-9]+(?:\.[a-z0-9-]+)+$/);
      expect(Object.isFrozen(slot), slot.key).toBe(true);
      expect(Object.isFrozen(slot.widths), slot.key).toBe(true);
      expect(['image', 'video']).toContain(slot.kind);
      expect(slot.maxBytes).toBeGreaterThan(0);
      expect(slot.minWidth).toBeGreaterThan(0);
      expect(slot.seedWidth).toBeGreaterThan(0);
      expect(slot.seedHeight).toBeGreaterThan(0);
      expect(slot.seedPath).toMatch(/^media\//);
      expect(SLOT_MAP[slot.key]).toBe(slot);
      expect(getSlot(slot.key)).toBe(slot);
    }
  });

  it('every slot has alt text, or derives it from product context', () => {
    for (const slot of SLOTS) {
      if (slot.productAlt) {
        expect(slot.productId, slot.key).toBeTruthy();
        expect(slot.alt.length, slot.key).toBeGreaterThan(0);
        expect(slot.section).toBe('Collection');
      } else {
        expect(slot.alt.trim().length, slot.key).toBeGreaterThan(8);
        expect(slot.productId).toBeNull();
      }
    }
  });

  it('every seed file exists under public/', () => {
    const missing = SLOTS.filter((slot) => !existsSync(resolve(root, 'public', slot.seedPath))).map((slot) => slot.key);
    expect(missing).toEqual([]);
  });

  it('every video slot has an image poster slot', () => {
    const videos = SLOTS.filter((slot) => slot.kind === 'video');
    expect(videos.length).toBe(3);
    for (const video of videos) {
      const posterKey = VIDEO_POSTER_SLOT[video.key];
      expect(posterKey, video.key).toBeTruthy();
      expect(SLOT_MAP[posterKey]?.kind, video.key).toBe('image');
      expect(video.widths).toEqual([]);
      expect(video.renderWidth).toBeGreaterThan(0);
    }
    for (const key of Object.keys(VIDEO_POSTER_SLOT)) {
      expect(SLOT_MAP[key]?.kind, key).toBe('video');
    }
  });

  it('media limits and MIME allow-lists never include SVG', () => {
    expect(ALLOWED_FORMATS.image).not.toMatch(/svg/);
    expect(ALLOWED_FORMATS.video).toBe('mp4,webm');
    for (const list of Object.values(ALLOWED_MIME)) {
      expect(list.join(',')).not.toMatch(/svg/i);
    }
    expect(ALLOWED_MIME.image).toContain('image/webp');
    expect(ALLOWED_MIME.video).toContain('video/mp4');
  });

  it('getSlot throws for unknown keys and altForSlot returns empty', () => {
    expect(() => getSlot('nope.nope')).toThrow(/Unknown media slot/);
    expect(altForSlot('nope.nope')).toBe('');
  });

  it('derives product alt text from the live name and colour', () => {
    expect(altForSlot('product.og-runner.white-navy', { productName: 'OG Runner', colourName: 'White / Navy' })).toBe(
      'OG Runner - White / Navy',
    );
    expect(altForSlot('product.graphic-tee.photo', { productName: 'SIDE B Graphic Tee' })).toBe('SIDE B Graphic Tee');
    expect(altForSlot('product.graphic-tee.photo')).toBe(SLOT_MAP['product.graphic-tee.photo'].alt);
    expect(altForSlot('duo.left.photo')).toBe(SLOT_MAP['duo.left.photo'].alt);
  });

  it('computes aspect drift and upload-limit checks', () => {
    expect(aspectDrift('duo.left.photo', 1200, 800)).toBeCloseTo(0, 5);
    expect(aspectDrift('duo.left.photo', 800, 1200)).toBeGreaterThan(0.12);
    expect(aspectDrift('duo.left.photo', 0, 800)).toBe(0);
    expect(aspectDrift('unknown.slot', 10, 10)).toBe(0);
    expect(fitsUploadLimit('hero.poster.desktop', 1024)).toBe(true);
    expect(fitsUploadLimit('hero.poster.desktop', 0)).toBe(false);
    expect(fitsUploadLimit('hero.poster.desktop', 11 * 1024 * 1024)).toBe(false);
    expect(fitsUploadLimit('nope.nope', 10)).toBe(false);
  });
});

describe('seed content vs registry', () => {
  it('covers exactly the registry slots and validates against the schema', () => {
    expect(Object.keys(seed.slots).sort()).toEqual([...SLOT_KEYS].sort());
    expect(validateContent(seed).ok).toBe(true);
    expect(seedContent().version).toBe(seed.version);
  });

  it('has the 13 fixed product ids in display order', () => {
    expect(PRODUCT_IDS).toHaveLength(13);
    expect(new Set(PRODUCT_IDS).size).toBe(13);
    expect(seed.products.map((product) => product.id)).toEqual([...PRODUCT_IDS]);
    expect(Object.isFrozen(PRODUCT_IDS)).toBe(true);
  });

  it('covers every product slot in the registry and seed content', () => {
    const productSlotKeysInRegistry = SLOTS.filter((slot) => slot.productId).map((slot) => slot.key);
    const expected = PRODUCT_IDS.flatMap((id) => productSlotKeys(id));
    expect(productSlotKeysInRegistry.sort()).toEqual([...expected].sort());
    for (const id of PRODUCT_IDS) {
      for (const key of productSlotKeys(id)) {
        expect(SLOT_MAP[key]?.productId, key).toBe(id);
        expect(seed.slots[key], key).toBeTruthy();
      }
    }
    expect(COLOURWAYS['og-runner']).toHaveLength(2);
  });
});

describe('catalogue helpers', () => {
  const media = createMediaLookup(null);

  it('resolves main photo keys, including colourway products', () => {
    expect(mainPhotoKey('og-runner')).toBe('product.og-runner.white-navy');
    expect(mainPhotoKey('graphic-tee')).toBe('product.graphic-tee.photo');
    expect(productSlotKeys('og-runner')).toEqual(['product.og-runner.white-navy', 'product.og-runner.cream-grey']);
    expect(productSlotKeys('graphic-tee')).toEqual(['product.graphic-tee.photo']);
  });

  it('builds render-ready products from content rows and media', () => {
    const products = buildProducts(seed.products, media);
    expect(products.map((product) => product.id)).toEqual([...PRODUCT_IDS]);
    const tee = products.find((product) => product.id === 'graphic-tee');
    expect(tee.name).toBe('SIDE B Graphic Tee');
    expect(tee.price).toBe(22);
    expect(tee.priceText).toBe('$22');
    expect(tee.imageKey).toBe('product.graphic-tee.photo');
    expect(tee.image.src).toBe(SLOT_MAP['product.graphic-tee.photo'].seedPath);
    expect(tee.alt).toBe('SIDE B Graphic Tee');
    expect(tee.colourways).toEqual([]);

    const runner = products.find((product) => product.id === 'og-runner');
    expect(runner.priceText).toBe('$50');
    expect(runner.colourways).toHaveLength(2);
    expect(runner.colourways[0].alt).toBe('OG Runner - White / Navy');
    expect(runner.imageKey).toBe('product.og-runner.white-navy');
    expect(runner.image.src).toBe(SLOT_MAP['product.og-runner.white-navy'].seedPath);
    expect(runner.alt).toBe('OG Runner - White / Navy');
  });

  it('falls back for missing rows and cleans names', () => {
    const products = buildProducts([{ id: 'graphic-tee', name: '  New   Tee ', price: 25 }], media);
    const tee = products.find((product) => product.id === 'graphic-tee');
    expect(tee.name).toBe('New Tee');
    expect(tee.priceText).toBe('$25');
    const missing = products.find((product) => product.id === 'og-runner');
    expect(missing.price).toBe(0);
    expect(missing.name).toBe('og-runner');
    expect(() => buildProducts(null, media)).not.toThrow();
  });
});

describe('media lookup', () => {
  it('returns the seed entry for missing or invalid manifest entries', () => {
    const lookup = createMediaLookup({ 'duo.left.photo': { kind: 'image', src: 'x', sources: [] } });
    expect(lookup.get('duo.left.photo').src).toBe('x');
    expect(lookup.isManaged('duo.left.photo')).toBe(false);
    const fallback = lookup.get('maker.portrait.photo');
    expect(fallback.source).toBe('seed');
    expect(fallback.src).toBe(SLOT_MAP['maker.portrait.photo'].seedPath);
    expect(lookup.get('hero.video.desktop')).toMatchObject({
      kind: 'video',
      source: 'seed',
      src: 'media/videos/hero-desktop.mp4',
    });
    const bad = createMediaLookup({ 'duo.left.photo': { src: 'x' }, 'og.photo.main': 'nope' });
    expect(bad.get('duo.left.photo').source).toBe('seed');
    expect(bad.get('og.photo.main').source).toBe('seed');
    expect(createMediaLookup(undefined).get('site.og').src).toBe('media/share/og-cover.jpg');
  });

  it('reports managed entries and builds srcsets', () => {
    const lookup = createMediaLookup({
      'duo.left.photo': {
        kind: 'image',
        source: 'managed',
        src: 'media/managed/x.webp',
        sources: [
          { w: 480, webp: 'media/managed/x-480.webp' },
          { w: 800, webp: 'media/managed/x-800.webp' },
          { w: 0, webp: 'bad' },
        ],
      },
    });
    expect(lookup.isManaged('duo.left.photo')).toBe(true);
    expect(lookup.isManaged('og.photo.main')).toBe(false);
    expect(srcsetFor(lookup.get('duo.left.photo'))).toBe(
      'media/managed/x-480.webp 480w, media/managed/x-800.webp 800w',
    );
    expect(srcsetFor({ sources: [{ w: 480, webp: 'a' }] })).toBe('');
    expect(srcsetFor(null)).toBe('');
  });

  it('seedEntry throws for unknown slots', () => {
    expect(() => seedEntry('nope.nope')).toThrow(/Unknown media slot/);
  });
});

describe('mergeProducts', () => {
  it('overrides valid name and price and ignores invalid rows', () => {
    const merged = mergeProducts([
      { id: 'graphic-tee', name: '  Fresh Tee  ', price: 30 },
      { id: 'og-runner', name: '', price: 'bad' },
      { id: 'unknown-product', name: 'Hacker', price: 1 },
      { id: 'side-b-classic-cap', name: 'Cap', price: 99999 },
    ]);
    expect(merged.map((product) => product.id)).toEqual([...PRODUCT_IDS]);
    expect(merged[0]).toEqual({ id: 'graphic-tee', name: 'Fresh Tee', price: 30 });
    expect(merged[1]).toEqual({ id: 'og-runner', name: 'OG Runner', price: 50 });
    expect(merged.find((product) => product.id === 'side-b-classic-cap')).toEqual({
      id: 'side-b-classic-cap',
      name: 'Cap',
      price: 13,
    });
    expect(merged.find((product) => product.id === 'unknown-product')).toBeUndefined();
  });

  it('falls back to the seed when the fetched list is missing or malformed', () => {
    expect(mergeProducts(null)).toEqual(seed.products);
    expect(mergeProducts('nope')).toEqual(seed.products);
    expect(mergeProducts([])).toEqual(seed.products);
    expect(mergeProducts([{ id: 'rewind-roller', name: 123, price: 101 }])[11]).toEqual({
      id: 'rewind-roller',
      name: '123',
      price: 101,
    });
  });
});

describe('generated content artefact', () => {
  it('normaliseContent always returns a complete, valid document', () => {
    const doc = normaliseContent({
      version: 7,
      updatedAt: '2026-01-01T00:00:00.000Z',
      products: [{ id: 'graphic-tee', name: 'Updated Tee', price: 21.5 }],
      slots: {},
    });
    expect(doc.version).toBe(7);
    expect(doc.products).toHaveLength(13);
    expect(doc.products[0]).toEqual({ id: 'graphic-tee', name: 'Updated Tee', price: 21.5 });
    expect(Object.keys(doc.slots)).toHaveLength(SLOT_KEYS.length);
    expect(validateContent(doc).ok).toBe(true);
  });

  it('the committed public copy (when present) matches the registry', () => {
    const generated = resolve(root, 'public/content/content.generated.json');
    if (!existsSync(generated)) return;
    const parsed = JSON.parse(readFileSync(generated, 'utf8'));
    expect(validateContent(parsed).ok).toBe(true);
  });
});
