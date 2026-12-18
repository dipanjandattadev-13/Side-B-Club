/* SIDE B CLUB — applies loaded media and static site details to the page
   markup (src/data/view.js). Text is only ever set with textContent /
   setAttribute; media comes from the slot registry and the manifest. */

import { qs, setAttr } from '../lib/dom.js';
import { applyImage } from '../lib/media.js';
import { altForSlot } from '../config/slots.js';
import { site, developerLinkUrl } from '../config/site.js';

/** Static page images and their slot keys, alt text and responsive sizes. */
const PAGE_IMAGES = [
  ['#duoLeft', 'duo.left.photo', '(max-width:600px) 47vw, 30vw', false],
  ['#duoRight', 'duo.right.photo', '(max-width:600px) 47vw, 30vw', false],
  ['#makerPortrait', 'maker.portrait.photo', '(max-width:600px) 52vw, 32vw', false],
  ['#ogHero', 'og.photo.main', '(max-width:1023px) 90vw, 50vw', false],
  ['#ogDetail', 'og.photo.detail', '(max-width:600px) 84vw, 30vw', false],
];

/**
 * Apply the slot media to every static <img> on the page.
 * @param {ReturnType<import('../lib/media.js').createMediaLookup>} media
 */
export function applyPageMedia(media) {
  PAGE_IMAGES.forEach(([selector, key, sizes, eager]) => {
    const img = qs(selector);
    if (!img) return;
    applyImage(img, media.get(key), { alt: altForSlot(key), sizes, eager });
  });
}

/** Browser chrome colours come from the CSS tokens (the only place colour values live). */
export function applyBrowserChrome() {
  const styles = getComputedStyle(document.documentElement);
  const read = (role) => styles.getPropertyValue(`--${role}`).trim();
  const page = read('page');
  if (page) {
    let meta = qs('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', page);
  }
  const yellow = read('yellow');
  const ink = read('ink');
  const icon = qs('#siteFavicon');
  if (icon && yellow && ink) {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
      `<rect width="32" height="32" rx="5" fill="${yellow}" stroke="${ink}" stroke-width="2"/>` +
      `<circle cx="11" cy="16" r="4" fill="none" stroke="${ink}" stroke-width="2"/>` +
      `<circle cx="21" cy="16" r="4" fill="none" stroke="${ink}" stroke-width="2"/>` +
      '</svg>';
    icon.setAttribute('href', `data:image/svg+xml,${encodeURIComponent(svg)}`);
  }
}

/**
 * Footer developer credit: label is always shown as text; the link is only
 * rendered once the owner replaces the TODO portfolio URL in src/config/site.js
 * (so the deployed site never ships a dead link). The `<meta name="author">`
 * is set in index.html and repeated here from the single config value.
 */
export function applyDeveloperCredit() {
  const host = qs('#footCredit');
  if (host) {
    host.replaceChildren();
    host.appendChild(document.createTextNode('Developer: '));
    const url = developerLinkUrl();
    if (url) {
      const link = document.createElement('a');
      link.href = url;
      link.rel = 'noopener noreferrer';
      link.target = '_blank';
      link.textContent = site.developer.label;
      host.appendChild(link);
    } else {
      const span = document.createElement('span');
      span.textContent = site.developer.label;
      host.appendChild(span);
    }
  }
  setAttr(qs('#footCredit'), 'aria-label', `Developer: ${site.developer.label}`);
}
