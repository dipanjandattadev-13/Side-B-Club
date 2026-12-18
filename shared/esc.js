/* SIDE B CLUB - HTML escaping (shared/esc.js).
   Single helper for any string interpolated into markup (public site and
   admin). Building nodes with textContent stays the default. */

const ENTITIES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * Escape a value for safe interpolation into HTML text or a quoted attribute.
 * @param {unknown} value
 * @returns {string}
 */
export function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ENTITIES[char]);
}
