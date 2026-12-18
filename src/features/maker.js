/* SIDE B CLUB — Maker section illustrated centrepiece (src/features/maker.js). */

import { createMakerMarkup, MAKER_PRESETS, MAKER_PLACEMENTS, MAKER_LABELS } from '../art/maker.js';

export function initMaker(figure, illustration = {}) {
  if (!figure) return null;
  const preset = MAKER_PRESETS.includes(illustration.preset) ? illustration.preset : 'desk';
  const placement = MAKER_PLACEMENTS.includes(illustration.placement) ? illustration.placement : 'left';
  const rawScale = Number(illustration.scale);
  const scale = Number.isFinite(rawScale) ? Math.min(1.4, Math.max(0.6, rawScale)) : 1;

  figure.dataset.placement = placement;
  figure.dataset.preset = preset;
  figure.style.setProperty('--maker-scale', String(scale));
  figure.innerHTML = createMakerMarkup({
    preset,
    label: MAKER_LABELS[preset] || MAKER_LABELS.desk,
  });

  return {
    destroy() {
      figure.replaceChildren();
    },
  };
}
