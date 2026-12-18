/* SIDE B CLUB — first-load release (src/features/loader.js).
   The document opens on the page colour behind a small cassette loader
   (#siteLoader). This controller waits for the app to render, the
   self-hosted font, the hero poster and any first-screen images that are not
   lazy, then swaps `is-loading` for `is-loaded`: the loader fades out and the
   hero/header entrance (features/hero.js) plays from `sideb:ready`.

   - A hard 4 s timeout guarantees the page is never held hostage by a slow
     asset; content errors release the page immediately through fail().
   - Repeat visits in the same tab (sessionStorage `sideb:visited`) skip the
     asset wait and release as soon as the app has rendered.
   - Reduced motion skips the reel spin in CSS and fades the loader in 150 ms.
   - Without JavaScript the loader is hidden by CSS/noscript.css. */

import { qs, qsa } from '../lib/dom.js';

const HARD_TIMEOUT_MS = 4000;
const VISITED_KEY = 'sideb:visited';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Decode an image element (never rejects). */
function decodeElement(img) {
  if (!img || typeof img.decode !== 'function') return Promise.resolve();
  return img.decode().catch(() => {});
}

/** Resolve when an image URL has loaded and decoded (never rejects). */
function decodeImageSource(src) {
  if (!src) return Promise.resolve();
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (typeof img.decode === 'function') img.decode().then(resolve, resolve);
      else resolve();
    };
    img.onerror = () => resolve();
    img.src = src;
  });
}

function firstScreenImages() {
  const vh = window.innerHeight || document.documentElement.clientHeight || 900;
  return qsa('img').filter((img) => {
    const loading = (img.getAttribute('loading') || '').toLowerCase();
    if (loading === 'lazy') return false;
    const rect = img.getBoundingClientRect();
    return rect.top < vh && rect.bottom > 0;
  });
}

function waitForFonts() {
  if (typeof document.fonts === 'undefined') return Promise.resolve();
  const load = document.fonts.load
    ? document.fonts.load('400 16px "Roboto Flex"', 'SIDE B CLUB').catch(() => {})
    : Promise.resolve();
  return Promise.allSettled([load, document.fonts.ready]);
}

function wasVisited() {
  try {
    return window.sessionStorage.getItem(VISITED_KEY) === '1';
  } catch {
    return false;
  }
}

function markVisited() {
  try {
    window.sessionStorage.setItem(VISITED_KEY, '1');
  } catch {
    /* private mode / storage disabled */
  }
}

function release() {
  const root = document.documentElement;
  if (!root.classList.contains('is-loading') && root.classList.contains('is-loaded')) return;
  root.classList.add('is-loaded');
  root.classList.remove('is-loading');
  document.dispatchEvent(new CustomEvent('sideb:ready'));
}

/**
 * Initialise the first-load release controller.
 * @returns {{ ready: () => void, fail: () => void, isReleased: () => boolean }}
 */
export function initLoader() {
  const state = { released: false, visited: wasVisited() };
  const loaderEl = qs('#siteLoader');
  if (state.visited) loaderEl?.setAttribute('hidden', '');

  let resolveAppReady;
  const appReady = new Promise((resolve) => {
    resolveAppReady = resolve;
  });
  const timeout = delay(HARD_TIMEOUT_MS);

  function finish() {
    if (state.released) return;
    state.released = true;
    if (state.visited && loaderEl) loaderEl.remove();
    markVisited();
    release();
  }

  async function run() {
    await Promise.race([appReady, timeout]);

    /* Repeat visit in this tab: the loader was never shown, so just hand over
       to the entrance as soon as the app has rendered. */
    if (state.visited) {
      finish();
      return;
    }

    const poster = qs('#heroVideo')?.getAttribute('poster') || '';
    await Promise.race([
      Promise.allSettled([
        waitForFonts(),
        decodeImageSource(poster),
        Promise.allSettled(firstScreenImages().map(decodeElement)),
      ]),
      timeout,
    ]);
    finish();
  }

  run();

  return {
    ready() {
      resolveAppReady();
    },
    fail() {
      finish();
    },
    isReleased: () => state.released,
  };
}
