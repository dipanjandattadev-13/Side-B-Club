import { defineConfig } from 'vite';
import { SYMBOL_DEFS, SYMBOLS } from './src/art/symbols.js';
import { site, isTodoValue } from './src/config/site.js';

/* Inline the original SVG symbol sprite into index.html at build (and dev)
   time so every <use href="#sym-..."> resolves before any JavaScript runs.
   The runtime mountSymbols() remains a no-JS-safe no-op because the
   injected holder carries data-mounted="true". */
function inlineSpritePlugin() {
  const sprite =
    '<svg class="svg-defs" aria-hidden="true" focusable="false" width="0" height="0">' +
    `<defs>${SYMBOL_DEFS}${SYMBOLS}</defs></svg>`;
  return {
    name: 'side-b-inline-sprite',
    transformIndexHtml(html) {
      return html.replace('<div id="art-defs"></div>', () => `<div id="art-defs" data-mounted="true">${sprite}</div>`);
    },
  };
}

/* Dev only: Vite normally injects CSS through JavaScript from main.js, so a
   hard reload paints the bare HTML (unstyled icons at full size) until the
   module graph loads. Linking the stylesheet directly in dev keeps the first
   paint styled; the production build already gets a render-blocking CSS
   <link> from Vite itself. */
function devStylesheetPlugin() {
  return {
    name: 'side-b-dev-stylesheet',
    apply: 'serve',
    transformIndexHtml() {
      return [
        {
          tag: 'link',
          attrs: { rel: 'stylesheet', href: '/src/styles/index.css?direct' },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

/* Loud build-time reminder for the two owner placeholders in
   src/config/site.js. It must never fail the build (a placeholder is valid
   while the owner has not picked a final URL) but it should be impossible to
   ship without noticing. */
function ownerTodoNoticePlugin() {
  return {
    name: 'side-b-owner-todos',
    apply: 'build',
    buildStart() {
      const pending = [];
      if (isTodoValue(site.developer.url)) pending.push('site.developer.url (footer credit link is rendered unlinked)');
      if (isTodoValue(site.siteUrl)) pending.push('site.siteUrl (canonical / og:url / og:image)');
      if (pending.length) {
        this.warn(
          `OWNER TODO still pending in src/config/site.js:\n  - ${pending.join('\n  - ')}\n  See the Hosting section of README.md before going live.`,
        );
      }
    },
  };
}

export default defineConfig({
  // Static single-page site. Media lives in public/media (free stock, see
  // MEDIA-CREDITS.md) and is copied verbatim to dist/media at build time.
  // The admin app is a separate entry with its own config (admin/vite.config.js)
  // so none of its code or styles can leak into the public bundle.
  base: './',
  plugins: [inlineSpritePlugin(), devStylesheetPlugin(), ownerTodoNoticePlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    /* Transpile for Safari / iOS 14+, not only the newest baseline, so older
       iPhones can parse and run the bundle. The CSS target matches the oldest
       supported Safari so the minifier keeps the hand-written fallback
       declarations (vh before svh, hidden before clip, plain colours before
       color-mix) instead of discarding them as unsupported-then-redundant.
       See tokens.css, base.css and responsive.css. */
    target: ['es2020', 'safari14'],
    cssTarget: ['safari14', 'ios14'],
    // Inline nothing: fonts, media and the loader CSS are already static files
    // under public/, and keeping JS/CSS as separate hashed files lets the
    // browser cache them independently of index.html.
    assetsInlineLimit: 0,
    rollupOptions: {
      input: { main: 'index.html' },
    },
  },
});
