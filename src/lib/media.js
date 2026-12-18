/* SIDE B CLUB — media manifest access and <img> application (src/lib/media.js).
   The build sync writes public/media/media-manifest.json. If that fetch
   fails, every slot falls back to its committed seed asset from the registry,
   so the page always renders complete media. */

import { SLOT_MAP } from '../config/slots.js';

/** Seed fallback entry for a slot key, in the same shape as a manifest entry. */
export function seedEntry(key) {
  const slot = SLOT_MAP[key];
  if (!slot) throw new Error(`Unknown media slot: ${key}`);
  if (slot.kind === 'video') {
    return {
      kind: 'video',
      source: 'seed',
      src: slot.seedPath,
      width: slot.seedWidth,
      height: slot.seedHeight,
    };
  }
  return {
    kind: 'image',
    source: 'seed',
    src: slot.seedPath,
    width: slot.seedWidth,
    height: slot.seedHeight,
    sources: [{ w: slot.seedWidth, webp: slot.seedPath }],
  };
}

/**
 * Wrap a manifest map so lookups never return holes.
 * @param {Record<string, object> | null | undefined} slots
 */
export function createMediaLookup(slots) {
  return {
    /** @param {string} key */
    get(key) {
      const entry = slots && typeof slots === 'object' ? slots[key] : null;
      if (entry && typeof entry === 'object' && typeof entry.src === 'string' && entry.src) {
        if (entry.kind === 'video' || Array.isArray(entry.sources)) return entry;
      }
      return seedEntry(key);
    },
    /** True when the slot is served from an admin-managed upload. */
    isManaged(key) {
      return Boolean(slots && slots[key] && slots[key].source === 'managed');
    },
  };
}

/** Build a WebP srcset string from a manifest image entry ('' when single-size). */
export function srcsetFor(entry) {
  if (!entry || !Array.isArray(entry.sources) || entry.sources.length < 2) return '';
  return entry.sources
    .filter((source) => source && Number.isFinite(source.w) && source.w > 0 && source.webp)
    .map((source) => `${source.webp} ${source.w}w`)
    .join(', ');
}

/**
 * Apply a manifest image entry to an <img>. All attributes are static text
 * from the manifest / registry (never admin-editable markup).
 * @param {HTMLImageElement} img
 * @param {object} entry
 * @param {{ alt?: string, sizes?: string, eager?: boolean }} [options]
 */
export function applyImage(img, entry, { alt = '', sizes = '100vw', eager = false } = {}) {
  if (!img || !entry || !entry.src) return;
  img.alt = alt || '';
  if (Number.isFinite(entry.width) && entry.width > 0) img.setAttribute('width', String(entry.width));
  if (Number.isFinite(entry.height) && entry.height > 0) img.setAttribute('height', String(entry.height));
  img.loading = eager ? 'eager' : 'lazy';
  img.decoding = 'async';
  const srcset = srcsetFor(entry);
  if (srcset) {
    img.setAttribute('srcset', srcset);
    img.setAttribute('sizes', sizes);
  } else {
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
  }
  img.src = entry.src;
}
