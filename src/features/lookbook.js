/* SIDE B CLUB - lookbook list and scroll accordion (src/features/lookbook.js).
   The list is a normal-flow stack of product titles (pre-footer list): as you
   scroll, the item whose title approaches the lower activation line opens its
   photo underneath while the previous item folds shut. The collapsible
   contents are all the same height (one square media), so one open + the rest
   closed keeps the section height constant while scrubbing between rows.
   Side icons are driven by the decoration engine's scrubbed section trigger
   (see features/decor.js), so they glide through the section with the scroll. */

import { el, clear } from '../lib/dom.js';
import { applyImage } from '../lib/media.js';
import { gsap, ScrollTrigger } from '../lib/gsap.js';
import { prefersReducedMotion, onMotionChange } from '../lib/motion.js';

const OPEN_DURATION = 0.6;
const ACTIVE_LINE = 0.32; // the active product's title sits at 32% of the viewport

export function renderLookbook(rows, products = []) {
  if (!rows) return [];
  clear(rows);
  const items = [];
  products.forEach((product, index) => {
    const img = el('img');
    const first = product.colourways?.[0];
    applyImage(img, first ? first.entry : product.image, {
      alt: first ? first.alt : product.alt,
      sizes: '(max-width:1023px) 78vw, 30vw',
    });
    const content = el('div', { class: 'look-content' }, [
      el('div', { class: 'look-content-inner' }, [
        el('span', { class: 'idx', 'aria-hidden': 'true', text: `[${String(index + 1).padStart(2, '0')}]` }),
        el('figure', { class: 'look-media' }, [img]),
        el('span', { class: 'price', text: product.priceText }),
      ]),
    ]);
    const row = el('li', { class: 'look-row' }, [el('h3', { class: 'look-name', text: product.name }), content]);
    rows.appendChild(row);
    items.push({ row, content, title: row.querySelector('.look-name') });
  });
  return items;
}

export function initLookbook(section, items) {
  if (!section || !items?.length) return { destroy() {} };
  const rowsEl = section.querySelector('#lookRows') || items[0].row.parentElement;

  let live = false;
  let destroyed = false;
  let active = -1;
  let metrics = null;
  let scrollTrigger = null;

  /* Measure the intrinsic stack: every title's offset from the top of the
     list when all contents are closed, plus each content's natural height.
     `row height - content height` is the closed height regardless of whether
     a row is currently open or mid-tween. */
  function measure() {
    const firstTitle = items[0].title.getBoundingClientRect();
    const firstRow = items[0].row.getBoundingClientRect();
    const lead = firstTitle.top - firstRow.top;
    let acc = lead;
    const rows = items.map(({ row, content }) => {
      const closed = row.getBoundingClientRect().height - content.getBoundingClientRect().height;
      const entry = { t: acc, closed, open: content.firstElementChild.getBoundingClientRect().height };
      acc += closed;
      return entry;
    });
    metrics = {
      top: rowsEl.getBoundingClientRect().top + window.scrollY,
      rows,
    };
    if (live && active >= 0) {
      items.forEach((item, index) => {
        gsap.set(item.content, { height: index === active ? rows[index].open : 0 });
      });
    }
  }

  function paintRow(index, immediate) {
    const item = items[index];
    const target = metrics.rows[index].open;
    gsap.killTweensOf(item.content);
    if (immediate) {
      gsap.set(item.content, { height: target });
    } else {
      gsap.to(item.content, { height: target, duration: OPEN_DURATION, ease: 'power1.out', overwrite: 'auto' });
    }
  }

  function setActive(index, immediate = false) {
    if (index === active) return;
    const previous = active;
    active = index;
    items.forEach((item, i) => {
      item.row.classList.toggle('is-open', i === active);
    });
    if (previous >= 0) {
      const item = items[previous];
      gsap.killTweensOf(item.content);
      if (immediate) gsap.set(item.content, { height: 0 });
      else gsap.to(item.content, { height: 0, duration: OPEN_DURATION, ease: 'power1.out', overwrite: 'auto' });
    }
    if (active >= 0) paintRow(active, immediate);
  }

  /* Each row's intrinsic title top T is where it sits with every content
     closed. The active product is the last row whose title has crossed 32% of
     the viewport in that intrinsic stack. Switching closes the old photo
     above the new title while opening the new photo below it, so the incoming
     title slides up into the 32% line, and the band between two rows'
     thresholds keeps the switch from bouncing. */
  function sync(immediate = false) {
    if (!live || !metrics) return;
    const y = window.scrollY - metrics.top;
    const line = window.innerHeight * ACTIVE_LINE;
    let next = 0;
    for (let i = items.length - 1; i >= 0; i -= 1) {
      if (y >= metrics.rows[i].t - line) {
        next = i;
        break;
      }
    }
    if (next !== active) setActive(next, immediate);
  }

  function activate() {
    if (live || destroyed) return;
    live = true;
    active = -1;
    section.classList.add('is-live');
    items.forEach((item) => {
      item.row.classList.remove('is-open');
      gsap.set(item.content, { height: 0 });
    });
    measure();
    sync(true);
    measure();
    scrollTrigger = ScrollTrigger.create({
      trigger: section,
      start: 'top bottom',
      end: 'bottom top',
      invalidateOnRefresh: true,
      onUpdate: () => sync(false),
      onRefresh: () => {
        if (!live) return;
        measure();
        sync(true);
      },
    });
    ScrollTrigger.refresh();
  }

  function deactivate() {
    if (!live) return;
    live = false;
    if (scrollTrigger) {
      scrollTrigger.kill();
      scrollTrigger = null;
    }
    items.forEach((item) => {
      gsap.killTweensOf(item.content);
      gsap.set(item.content, { clearProps: 'all' });
      item.row.classList.remove('is-open');
    });
    section.classList.remove('is-live');
    active = -1;
    metrics = null;
    ScrollTrigger.refresh();
  }

  function evaluate() {
    if (destroyed) return;
    if (prefersReducedMotion()) deactivate();
    else activate();
  }

  const unsubscribeMotion = onMotionChange(evaluate);
  evaluate();

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsubscribeMotion();
      deactivate();
    },
  };
}
