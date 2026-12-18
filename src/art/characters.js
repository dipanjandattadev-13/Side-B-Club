/* SIDE B CLUB — the skater character (src/art/characters.js).
   Markup comes from the original illustration set (art/stitch-art.js): one
   complete hand-inked figure in a mid-air trick, with every fill mapped to a
   design token. There are no separate limb groups, so features/rider.js
   animates the whole figure instead of a bone rig.

   Per-instance `data-instance` keeps the figure identifiable when several
   characters mount; the accessible label is supplied as escaped text. */

import { STITCH_ART } from './stitch-art.js';
import { esc } from '../../shared/esc.js';

const SKATER_DEFAULT_LABEL =
  'Illustration of a skateboarder in a green jacket and orange cap pulling a mid-air trick on a yellow skateboard';

export function createSkaterMarkup({ instance = 'skater', label } = {}) {
  const safeInstance = String(instance).replace(/[^a-zA-Z0-9_-]/g, '-');
  const safeLabel = esc(label || SKATER_DEFAULT_LABEL);
  const art = STITCH_ART.skater;
  return `<svg class="skater-svg" viewBox="${art.viewBox}" role="img" aria-label="${safeLabel}" focusable="false" data-instance="${safeInstance}">${art.markup}</svg>`;
}
