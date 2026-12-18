/* SIDE B CLUB - site identity and owner details (src/config/site.js).
   The only place the developer credit URL and the public site URL live. */

export const site = Object.freeze({
  name: 'SIDE B CLUB',
  author: 'Datta13',
  /** Production origin. TODO(owner): confirm once the Vercel domain is known. */
  siteUrl: 'https://side-b-club.vercel.app',
  /** Footer credit. TODO(owner): replace with the real portfolio URL. */
  developer: Object.freeze({
    label: 'DATTA13',
    url: 'TODO-PORTFOLIO-URL',
  }),
});

/** True while a value is still the placeholder the owner must replace. */
export function isTodoValue(value) {
  return typeof value !== 'string' || !value || value.startsWith('TODO');
}

/**
 * The developer link target, or null while the URL is still a TODO so the
 * footer never renders a dead link.
 * @returns {string | null}
 */
export function developerLinkUrl() {
  return isTodoValue(site.developer.url) ? null : site.developer.url;
}
