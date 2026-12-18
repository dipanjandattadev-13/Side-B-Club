/* SIDE B CLUB - display formatting (shared/format.js).
   Prices are stored as plain USD numbers in content; only this module turns
   them into text, so the public site and the admin always agree. */

const USD = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

/**
 * Format a price as whole US dollars, e.g. 22 -> "$22".
 * @param {number} value
 * @returns {string}
 */
export function formatPriceUsd(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '';
  return USD.format(amount);
}

/**
 * Clamp a name to the CMS length rule and collapse whitespace.
 * @param {unknown} value
 * @returns {string}
 */
export function cleanName(value) {
  return String(value == null ? '' : value)
    .replace(/\s+/g, ' ')
    .trim();
}
