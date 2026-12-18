/* SIDE B CLUB — catalogue structure (src/data/catalogue.js).
   Static product structure: ids, colourways and swatch tokens. Only the
   product NAME and PRICE are editable in the admin (content/content.generated.json);
   everything else lives here and in the slot registry. */

import { formatPriceUsd, cleanName } from '../../shared/format.js';
import { altForSlot } from '../config/slots.js';

/** Products in display order (matches the seed content and the slot registry). */
export const PRODUCT_IDS = Object.freeze([
  'graphic-tee',
  'og-runner',
  'rewind-track-jacket',
  'good-times-crewneck',
  'offbeat-track-pant',
  'tape-club-ringer-tee',
  'motion-flare-legging',
  'sidekick-utility-bag',
  'playback-sport-short',
  'sunset-shades',
  'side-b-classic-cap',
  'rewind-roller',
  'good-times-sport-socks',
]);

/** Extra colourways (besides the default single photo). `swatch` is a token role. */
export const COLOURWAYS = Object.freeze({
  'og-runner': Object.freeze([
    Object.freeze({ key: 'product.og-runner.white-navy', name: 'White / Navy', swatch: 'blue' }),
    Object.freeze({ key: 'product.og-runner.cream-grey', name: 'Cream / Grey', swatch: 'beige' }),
  ]),
});

/**
 * Default (main) photo slot for a product: its first colourway slot when the
 * product has colourways, otherwise product.<id>.photo.
 * @param {string} productId
 */
export function mainPhotoKey(productId) {
  const first = COLOURWAYS[productId]?.[0];
  return first ? first.key : `product.${productId}.photo`;
}

/**
 * Every media slot key used by a product (main photo plus extra colourways).
 * @param {string} productId
 * @returns {string[]}
 */
export function productSlotKeys(productId) {
  const colourways = COLOURWAYS[productId] || [];
  return colourways.length ? colourways.map((colourway) => colourway.key) : [`product.${productId}.photo`];
}

/**
 * Build render-ready products from the content rows and the media lookup.
 * @param {Array<{id:string,name:string,price:number}>} contentProducts
 * @param {ReturnType<import('../lib/media.js').createMediaLookup>} media
 */
export function buildProducts(contentProducts, media) {
  const byId = new Map((contentProducts || []).map((product) => [product.id, product]));
  return PRODUCT_IDS.map((id) => {
    const row = byId.get(id) || { id, name: id, price: 0 };
    const name = cleanName(row.name) || id;
    const price = Number(row.price);
    const priceText = formatPriceUsd(price);
    const colourways = (COLOURWAYS[id] || []).map((colourway) => ({
      key: colourway.key,
      name: colourway.name,
      swatch: colourway.swatch,
      entry: media.get(colourway.key),
      alt: altForSlot(colourway.key, { productName: name, colourName: colourway.name }),
    }));
    const imageKey = colourways.length ? colourways[0].key : mainPhotoKey(id);
    return {
      id,
      name,
      price,
      priceText,
      colourways,
      imageKey,
      image: colourways.length ? colourways[0].entry : media.get(imageKey),
      alt: colourways.length ? colourways[0].alt : altForSlot(imageKey, { productName: name }),
    };
  });
}
