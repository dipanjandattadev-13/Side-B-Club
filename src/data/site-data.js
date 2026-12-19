/* SIDE B CLUB — runtime site data (src/data/site-data.js).
   First asks /api/public, which serves the published products/slots and the
   media manifest from Redis + Cloudinary on every request, so an admin publish
   is visible on the next refresh with no rebuild wait.
   If that endpoint is unavailable (local preview, static hosting, outage), it
   falls back to the JSON written by scripts/sync-media.mjs at build time:
     content/content.generated.json  - published products (name, price) + slot values
     media/media-manifest.json       - resolved media URLs for every slot
   If both fail, the committed seed content and seed media paths take over, so
   the site never renders an empty catalogue. */

import seed from '../../content/content.seed.json';
import { createMediaLookup } from '../lib/media.js';
import { cleanName } from '../../shared/format.js';
import { PRODUCT_IDS } from './catalogue.js';

async function fetchJson(url) {
  try {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/** Live { content, manifest } from the public API, or null when unavailable. */
async function fetchLive() {
  const live = await fetchJson('/api/public');
  const valid =
    live &&
    live.content &&
    typeof live.content === 'object' &&
    live.manifest &&
    live.manifest.slots &&
    typeof live.manifest.slots === 'object';
  return valid ? live : null;
}

/** Merge fetched products over the seed catalogue, keeping only valid values. */
export function mergeProducts(publishedProducts, seedProducts = seed.products) {
  const published = new Map(
    (Array.isArray(publishedProducts) ? publishedProducts : [])
      .filter((item) => item && typeof item.id === 'string')
      .map((item) => [item.id, item]),
  );
  return seedProducts.map((fallback) => {
    const next = published.get(fallback.id);
    if (!next) return fallback;
    const name = cleanName(next.name).slice(0, 40);
    const price = Number(next.price);
    const priceOk = Number.isFinite(price) && price >= 0 && price <= 9999;
    return {
      id: fallback.id,
      name: name || fallback.name,
      price: priceOk ? Math.round(price * 100) / 100 : fallback.price,
    };
  });
}

/**
 * Load everything the page needs to render.
 * @returns {Promise<{ source: 'published' | 'seed', products: Array<{id:string,name:string,price:number}>, media: ReturnType<typeof createMediaLookup> }>}
 */
export async function loadSiteData() {
  const live = await fetchLive();
  const [content, manifest] = live
    ? [live.content, live.manifest]
    : await Promise.all([fetchJson('content/content.generated.json'), fetchJson('media/media-manifest.json')]);

  const validContent =
    content && Array.isArray(content.products) && content.products.length && content.slots ? content : null;
  const products = mergeProducts(validContent?.products);
  const known = new Set(PRODUCT_IDS);
  const slots = manifest && manifest.slots && typeof manifest.slots === 'object' ? manifest.slots : null;

  return {
    source: validContent ? 'published' : 'seed',
    products: products.filter((product) => known.has(product.id)),
    media: createMediaLookup(slots),
  };
}
