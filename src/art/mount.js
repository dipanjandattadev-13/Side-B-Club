/* SIDE B CLUB — mounts the original SVG library and character instances
   (src/art/mount.js). Markup comes only from our own illustration modules
   (never from admin data). */

import { SYMBOLS, SYMBOL_DEFS } from './symbols.js';
import { STITCH_ART } from './stitch-art.js';
import { createSkaterMarkup } from './characters.js';

let instanceCounter = 0;

export function mountSymbols(scope = document) {
  const holder = scope.querySelector?.('#art-defs') || document.getElementById('art-defs');
  if (!holder || holder.dataset.mounted === 'true') return holder;
  holder.innerHTML =
    '<svg class="svg-defs" aria-hidden="true" focusable="false" width="0" height="0">' +
    `<defs>${SYMBOL_DEFS}${SYMBOLS}</defs></svg>`;
  holder.dataset.mounted = 'true';
  return holder;
}

/* Reel ring overlays drawn on top of the tape art so CSS can spin them on
   hover/focus. Centres are in each illustration's own viewBox units. */
const TAPE_REEL_CENTRES = {
  blue: [
    [245, 242],
    [560, 242],
  ],
  yellow: [
    [245, 244],
    [561, 244],
  ],
  green: [
    [244, 244],
    [560, 244],
  ],
  orange: [
    [243, 242],
    [558, 241],
  ],
};

function reelOverlayMarkup([cx, cy]) {
  return (
    `<g transform="translate(${cx} ${cy})" aria-hidden="true">` +
    '<g class="tape-reel">' +
    '<circle r="26" fill="var(--page)" stroke="var(--ink)" stroke-width="5"></circle>' +
    '<circle r="7" fill="var(--ink)"></circle>' +
    '<circle cx="16" cy="0" r="4.5" fill="var(--ink)"></circle>' +
    '<circle cx="-8" cy="13.856" r="4.5" fill="var(--ink)"></circle>' +
    '<circle cx="-8" cy="-13.856" r="4.5" fill="var(--ink)"></circle>' +
    '</g></g>'
  );
}

/* Apply one of the four original cassette illustrations to a menu tape card. */
export function setTapeArt(card, theme) {
  if (!card) return;
  const key = `tape-${theme}`;
  const art = STITCH_ART[key] || STITCH_ART['tape-blue'];
  const svg = card.querySelector('.tape-art');
  if (!svg) return;
  svg.setAttribute('viewBox', art.viewBox);
  if (svg.dataset.art === key) return;
  const centres = TAPE_REEL_CENTRES[theme] || TAPE_REEL_CENTRES.blue;
  svg.innerHTML = art.markup + centres.map(reelOverlayMarkup).join('');
  svg.dataset.art = key;
}

export function mountMenuArt(scope = document) {
  scope.querySelectorAll?.('.tape-card').forEach((card) => {
    const theme = card.dataset.tapeTheme || 'blue';
    setTapeArt(card, theme);
  });
  const player = scope.querySelector?.('#playerBody');
  if (player && player.dataset.mounted !== 'true') {
    const art = STITCH_ART['player-body'];
    player.setAttribute('viewBox', art.viewBox);
    player.innerHTML = art.markup;
    player.dataset.mounted = 'true';
  }
}

export function mountSkater(container, { instance, label } = {}) {
  if (!container) return null;
  let svg = container.querySelector('svg.skater-svg');
  if (!svg) {
    const id = instance || container.id || `skater-${++instanceCounter}`;
    container.innerHTML = createSkaterMarkup({ instance: id, label });
    svg = container.querySelector('svg.skater-svg');
  }
  if (svg && label) svg.setAttribute('aria-label', label);
  return svg;
}
