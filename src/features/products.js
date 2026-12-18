/* SIDE B CLUB — product grid (src/features/products.js).
   Every colourway shows its own media from the slot registry / manifest;
   single-colour items get no swatch group. Nothing links to a fake shop and
   all text (product names and prices are admin-editable) is created with
   textContent. Product images are eager-loaded on demand through the
   IntersectionObserver only for the reveal class - the browser's own lazy
   loading handles the bytes. */

import { el, clear, safeVarRole } from '../lib/dom.js';
import { applyImage } from '../lib/media.js';

const CARD_SIZES = '(max-width:600px) 100vw, (max-width:1023px) 50vw, 34vw';

export function initProducts({ grid, kicker, products = [] }) {
  if (!grid) return { destroy() {} };
  const controller = new AbortController();
  const { signal } = controller;
  const cards = [];
  let observer = null;

  clear(grid);
  if (kicker) {
    const count = products.length;
    kicker.textContent = `The Collection — Vol. 01 · ${count} ${count === 1 ? 'piece' : 'pieces'}`;
  }

  products.forEach((product, index) => {
    const colourways = product.colourways || [];
    const initial = colourways[0] || null;
    const extraClass = index >= 3 && index <= 6 ? ' product-card--small' : '';

    const img = el('img');
    applyImage(img, initial ? initial.entry : product.image, {
      alt: initial ? initial.alt : product.alt,
      sizes: CARD_SIZES,
    });

    const mediaWrap = el('div', { class: 'product-media' }, [img]);
    const label = el('p', { class: 'product-label' });
    const renderLabel = (colourway) => {
      label.textContent = colourway ? `${product.name} — ${colourway.name}` : product.name;
    };
    renderLabel(initial);

    const text = el('div', { class: 'product-text' }, [
      label,
      el('p', { class: 'product-price', text: product.priceText }),
    ]);
    const meta = el('div', { class: 'product-meta' }, [text]);

    if (colourways.length > 1) {
      const swatchGroup = el('div', {
        class: 'swatches',
        role: 'group',
        'aria-label': `${product.name} colourways`,
      });
      const buttons = colourways.map((colourway, colourIndex) => {
        const button = el('button', {
          class: `swatch${colourIndex === 0 ? ' is-active' : ''}`,
          type: 'button',
          'aria-label': `${colourway.name} colourway`,
          'aria-pressed': colourIndex === 0 ? 'true' : 'false',
          dataset: { colourIndex: String(colourIndex) },
          style: { '--sw': safeVarRole(colourway.swatch) },
        });
        swatchGroup.appendChild(button);
        return button;
      });
      swatchGroup.addEventListener(
        'click',
        (event) => {
          const button = event.target.closest?.('.swatch');
          if (!button || !swatchGroup.contains(button)) return;
          const nextIndex = Number(button.dataset.colourIndex);
          const colourway = colourways[nextIndex];
          if (!colourway) return;
          buttons.forEach((candidate, candidateIndex) => {
            const active = candidateIndex === nextIndex;
            candidate.classList.toggle('is-active', active);
            candidate.setAttribute('aria-pressed', String(active));
          });
          applyImage(img, colourway.entry, { alt: colourway.alt, sizes: CARD_SIZES });
          renderLabel(colourway);
        },
        { signal },
      );
      meta.appendChild(swatchGroup);
    }

    const card = el(
      'article',
      {
        class: `product-card${extraClass}`,
        dataset: { index: String(index), product: product.id, colourway: initial?.name || '' },
        style: { '--delay': `${(index % 4) * 0.07}s` },
      },
      [mediaWrap, meta],
    );
    grid.appendChild(card);
    cards.push(card);
  });

  if (typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-inview');
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: '0px 0px -10% 0px', threshold: 0.05 },
    );
    cards.forEach((card) => observer.observe(card));
  } else {
    cards.forEach((card) => card.classList.add('is-inview'));
  }

  return {
    cards,
    destroy() {
      controller.abort();
      observer?.disconnect();
      observer = null;
      cards.forEach((card) => card.classList.remove('is-inview'));
    },
  };
}
