/* SIDE B CLUB — original illustrated maker centrepiece (src/art/maker.js).
   Three presets from the original illustration set, each a full-figure scene
   in the same hand-inked flat style as the skater and icons:
     desk   — the maker with rollerskates and a boombox
     sketch — the maker sitting on a stool, drawing on a sketchpad
     tape   — the maker holding a cassette tape
   All fills are design tokens (via stitch-art.js), so presets are safe to
   mount more than once. */

import { STITCH_ART } from './stitch-art.js';
import { esc } from '../../shared/esc.js';

export const MAKER_PRESETS = ['desk', 'sketch', 'tape'];
export const MAKER_PLACEMENTS = ['left', 'right', 'center'];

const ART_IDS = {
  desk: 'maker-desk',
  sketch: 'maker-sketch',
  tape: 'maker-tape',
};

export const MAKER_LABELS = {
  desk: 'Illustration of the maker in roller-skates with a boombox',
  sketch: 'Illustration of the maker sitting on a stool drawing on a sketchpad',
  tape: 'Illustration of the maker with roller-skates holding a cassette tape',
};

export function createMakerMarkup({ preset = 'desk', label } = {}) {
  const active = MAKER_PRESETS.includes(preset) ? preset : 'desk';
  const art = STITCH_ART[ART_IDS[active]];
  const safeLabel = esc(label || MAKER_LABELS[active]);
  return `<svg class="maker-svg" viewBox="${art.viewBox}" role="img" aria-label="${safeLabel}" focusable="false" data-preset="${active}">${art.markup}</svg>`;
}
