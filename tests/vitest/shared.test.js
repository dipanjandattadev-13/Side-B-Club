import { describe, it, expect } from 'vitest';
import { esc } from '../../shared/esc.js';
import { formatPriceUsd, cleanName } from '../../shared/format.js';
import { isHttpsUrl, isSafeUrl } from '../../shared/url.js';
import {
  ContentSchema,
  ProductEditSchema,
  ProductsUpdateSchema,
  RollbackSchema,
  SignUploadSchema,
  SlotEntrySchema,
  SlotUpdateSchema,
  parseWith,
  formatZodErrors,
} from '../../shared/schema.js';
import seed from '../../content/content.seed.json' with { type: 'json' };

const validSlot = {
  publicId: null,
  version: 0,
  resourceType: 'image',
  format: 'jpg',
  bytes: 1000,
  width: 1200,
  height: 800,
  credit: 'Pexels free stock',
};

describe('esc', () => {
  it('escapes the five HTML-sensitive characters', () => {
    expect(esc(`<a href="x" title='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  });

  it('returns an empty string for null and undefined and stringifies numbers', () => {
    expect(esc(null)).toBe('');
    expect(esc(undefined)).toBe('');
    expect(esc(42)).toBe('42');
  });

  it('leaves plain text untouched', () => {
    expect(esc('SIDE B CLUB - Good Times')).toBe('SIDE B CLUB - Good Times');
  });
});

describe('format', () => {
  it('formats USD prices as whole dollars', () => {
    expect(formatPriceUsd(22)).toBe('$22');
    expect(formatPriceUsd(0)).toBe('$0');
    expect(formatPriceUsd(50)).toBe('$50');
    expect(formatPriceUsd(19.5)).toBe('$20');
    expect(formatPriceUsd('33')).toBe('$33');
  });

  it('returns an empty string for non-numeric input', () => {
    expect(formatPriceUsd('abc')).toBe('');
    expect(formatPriceUsd(null)).toBe('$0');
    expect(formatPriceUsd(NaN)).toBe('');
    expect(formatPriceUsd(Infinity)).toBe('');
  });

  it('cleans names by collapsing whitespace and trimming', () => {
    expect(cleanName('  OG   Runner \n ')).toBe('OG Runner');
    expect(cleanName(null)).toBe('');
    expect(cleanName(undefined)).toBe('');
  });
});

describe('url safety', () => {
  it('accepts only https URLs', () => {
    expect(isHttpsUrl('https://side-b-club.vercel.app/x')).toBe(true);
    expect(isHttpsUrl('http://example.com')).toBe(false);
    expect(isHttpsUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpsUrl('not a url')).toBe(false);
    expect(isHttpsUrl(null)).toBe(false);
  });

  it('allows https, mailto and simple section hashes', () => {
    expect(isSafeUrl('https://example.com/path')).toBe(true);
    expect(isSafeUrl('mailto:hello@example.com')).toBe(true);
    expect(isSafeUrl('#collection')).toBe(true);
    expect(isSafeUrl('#top_2')).toBe(true);
  });

  it('rejects unsafe schemes, protocol-relative URLs and backslashes', () => {
    expect(isSafeUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeUrl('data:text/html,hi')).toBe(false);
    expect(isSafeUrl('http://example.com')).toBe(false);
    expect(isSafeUrl('//evil.example')).toBe(false);
    expect(isSafeUrl('https://example.com\\@evil.example')).toBe(false);
    expect(isSafeUrl('')).toBe(false);
    expect(isSafeUrl(null)).toBe(false);
    expect(isSafeUrl('#bad hash')).toBe(false);
  });

  it('honours the allowHash and allowMailto options', () => {
    expect(isSafeUrl('#collection', { allowHash: false })).toBe(false);
    expect(isSafeUrl('mailto:hello@example.com', { allowMailto: false })).toBe(false);
  });
});

describe('schemas', () => {
  it('accepts the committed seed content', () => {
    const result = ContentSchema.safeParse(seed);
    expect(result.success).toBe(true);
  });

  it('rejects unknown top-level and product fields', () => {
    expect(ContentSchema.safeParse({ ...seed, extra: true }).success).toBe(false);
    expect(ProductEditSchema.safeParse({ id: 'og-runner', name: 'OG Runner', price: 50, alt: 'x' }).success).toBe(
      false,
    );
    expect(SlotEntrySchema.safeParse({ ...validSlot, alt: 'nope' }).success).toBe(false);
  });

  it('enforces product name and price limits', () => {
    expect(ProductEditSchema.safeParse({ id: 'og-runner', name: '  OG Runner  ', price: 50.5 }).success).toBe(true);
    expect(ProductEditSchema.safeParse({ id: 'og-runner', name: '', price: 50 }).success).toBe(false);
    expect(ProductEditSchema.safeParse({ id: 'og-runner', name: 'x'.repeat(41), price: 50 }).success).toBe(false);
    expect(ProductEditSchema.safeParse({ id: 'og-runner', name: 'OG', price: 50.555 }).success).toBe(false);
    expect(ProductEditSchema.safeParse({ id: 'og-runner', name: 'OG', price: -1 }).success).toBe(false);
    expect(ProductEditSchema.safeParse({ id: 'og-runner', name: 'OG', price: 10000 }).success).toBe(false);
    expect(ProductEditSchema.safeParse({ id: 'BAD ID', name: 'OG', price: 50 }).success).toBe(false);
  });

  it('validates slot entries strictly', () => {
    expect(SlotEntrySchema.safeParse(validSlot).success).toBe(true);
    expect(SlotEntrySchema.safeParse({ ...validSlot, format: 'svg' }).success).toBe(false);
    expect(SlotEntrySchema.safeParse({ ...validSlot, publicId: '../../etc/passwd' }).success).toBe(false);
    expect(SlotEntrySchema.safeParse({ ...validSlot, resourceType: 'raw' }).success).toBe(false);
    expect(SlotEntrySchema.safeParse({ ...validSlot, bytes: 0 }).success).toBe(false);
    expect(SlotEntrySchema.safeParse({ ...validSlot, width: 1200.5 }).success).toBe(false);
  });

  it('rejects unknown or malformed slot keys in the content document', () => {
    const badKey = { ...seed, slots: { ...seed.slots, 'Not A Key': validSlot } };
    expect(ContentSchema.safeParse(badKey).success).toBe(false);
    const single = { ...seed, slots: { 'hero.poster.desktop': validSlot } };
    expect(ContentSchema.safeParse(single).success).toBe(true);
  });

  it('rejects duplicate product ids', () => {
    const duplicated = { ...seed, products: [seed.products[0], seed.products[0]] };
    expect(ContentSchema.safeParse(duplicated).success).toBe(false);
  });

  it('validates request bodies', () => {
    expect(ProductsUpdateSchema.safeParse({ products: seed.products }).success).toBe(true);
    expect(ProductsUpdateSchema.safeParse({ products: [] }).success).toBe(false);
    expect(ProductsUpdateSchema.safeParse({ products: seed.products, extra: 1 }).success).toBe(false);
    expect(SignUploadSchema.safeParse({ slot: 'hero.poster.desktop', mime: 'image/webp' }).success).toBe(true);
    expect(SignUploadSchema.safeParse({ slot: 'hero.poster.desktop', mime: 'image/svg+xml' }).success).toBe(false);
    expect(SignUploadSchema.safeParse({ slot: 'hero.poster.desktop', mime: 'text/html' }).success).toBe(false);
    expect(RollbackSchema.safeParse({ revision: 3 }).success).toBe(true);
    expect(RollbackSchema.safeParse({ revision: 0 }).success).toBe(false);
    expect(RollbackSchema.safeParse({ revision: 1.5 }).success).toBe(false);
    expect(SlotUpdateSchema.safeParse({ publicId: 'side-b-club/slots/a', version: 1 }).success).toBe(true);
    expect(SlotUpdateSchema.safeParse({ publicId: 'bad id!', version: 1 }).success).toBe(false);
    expect(SlotUpdateSchema.safeParse({ publicId: 'side-b-club/slots/a', version: 1, extra: true }).success).toBe(
      false,
    );
  });

  it('parseWith returns readable errors instead of throwing', () => {
    const ok = parseWith(RollbackSchema, { revision: 2 });
    expect(ok).toEqual({ ok: true, data: { revision: 2 }, errors: [] });
    const bad = parseWith(RollbackSchema, { revision: 'x' });
    expect(bad.ok).toBe(false);
    expect(bad.data).toBeNull();
    expect(bad.errors.join(' ')).toMatch(/^revision: /);
    expect(formatZodErrors(new Error('plain'))).toEqual(['Error: plain']);
  });
});
