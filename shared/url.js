/* SIDE B CLUB - URL safety helpers (shared/url.js).
   Shared by the browser, the build scripts and the Vercel Functions. */

/** True for https: URLs only. */
export function isHttpsUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    return new URL(value.trim()).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Allow section hashes (#name), mailto: and https: URLs only.
 * @param {unknown} value
 * @param {{ allowHash?: boolean, allowMailto?: boolean }} [options]
 */
export function isSafeUrl(value, { allowHash = true, allowMailto = true } = {}) {
  if (typeof value !== 'string') return false;
  const url = value.trim();
  if (!url) return false;
  if (url.startsWith('#')) return allowHash && /^#[A-Za-z0-9_-]+$/.test(url);
  if (url.startsWith('//') || url.includes('\\')) return false;
  if (allowMailto && /^mailto:[^\s<>]+@[^\s<>]+$/i.test(url)) return true;
  return isHttpsUrl(url);
}
