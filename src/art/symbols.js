/* SIDE B CLUB — original symbol library (src/art/symbols.js).
   Each symbol is defined once in the registry (with its intended use) and
   stamped into the page as a <symbol> referenced by <use href="#sym-...">.

   The artwork is the original illustration set (art/stitch-art.js); every
   fill is mapped to a CSS custom property from styles/tokens.css, so no
   colour literals live here and theme presets recolour the icons
   automatically. Decorative symbols are rendered with aria-hidden="true" by
   the markup. The one clipPath in the set (sym-sun) is namespaced and
   emitted once in SYMBOL_DEFS so any number of <use> instances can share it. */

import { STITCH_ART } from './stitch-art.js';

const SYMBOL_REGISTRY = [
  {
    id: 'sym-bolt',
    name: 'bolt',
    viewBox: STITCH_ART['sym-bolt'].viewBox,
    label: 'Lightning bolt',
    use: 'Hero, intro, rider, products, menu and footer decoration',
  },
  {
    id: 'sym-donut',
    name: 'donut',
    viewBox: STITCH_ART['sym-donut'].viewBox,
    label: 'Sprinkled ring, orange icing',
    use: 'Alternates with sym-donut-alt across hero, intro, rider, products, maker, crew, lookbook, footer and menu decoration',
  },
  {
    id: 'sym-donut-alt',
    name: 'donut-alt',
    viewBox: STITCH_ART['sym-donut-alt'].viewBox,
    label: 'Sprinkled ring, pink icing',
    use: 'Alternates with sym-donut across hero, intro, rider, products, maker, crew, lookbook, footer and menu decoration',
  },
  {
    id: 'sym-orb',
    name: 'orb',
    viewBox: STITCH_ART['sym-orb'].viewBox,
    label: 'Textured orb',
    use: 'Hero, intro, products, menu and footer decoration',
  },
  {
    id: 'sym-palm',
    name: 'palm',
    viewBox: STITCH_ART['sym-palm'].viewBox,
    label: 'Palm tree',
    use: 'Rider scene, crew section and menu backdrop',
  },
  {
    id: 'sym-note',
    name: 'note',
    viewBox: STITCH_ART['sym-note'].viewBox,
    label: 'Music notes',
    use: 'Intro statement',
  },
  {
    id: 'sym-star',
    name: 'star',
    viewBox: STITCH_ART['sym-star'].viewBox,
    label: 'Four-point sparkle',
    use: 'Hero, intro, products, menu and maker decoration',
  },
  {
    id: 'sym-cassette',
    name: 'cassette',
    viewBox: STITCH_ART['sym-cassette'].viewBox,
    label: 'Cassette tape',
    use: 'Products decoration, maker scene',
  },
  {
    id: 'sym-sun',
    name: 'sun',
    viewBox: STITCH_ART['sym-sun'].viewBox,
    label: 'Striped sunset disc',
    use: 'Rider scene, maker stage, menu decoration',
  },
  {
    id: 'sym-sneaker',
    name: 'sneaker',
    viewBox: STITCH_ART['sym-sneaker'].viewBox,
    label: 'OG Runner sneaker side view',
    use: 'OG Runner story illustration',
  },
];

/* Shared clipPath(s) used by the symbol artwork (defined once, referenced by id). */
export const SYMBOL_DEFS = STITCH_ART['sym-sun'].defs;

export const SYMBOLS = SYMBOL_REGISTRY.map(
  ({ id, viewBox }) => `<symbol id="${id}" viewBox="${viewBox}">${STITCH_ART[id].markup}</symbol>`,
).join('\n');
