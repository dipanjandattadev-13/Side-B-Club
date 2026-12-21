/* SIDE B CLUB — reusable decoration engine (src/features/decor.js).
   Every decorative icon is driven by data attributes, so no section needs
   bespoke animation code:

     data-fly="y:-220,220;x:0,10vw;rotate:135,-45"
        Scrubbed travel between a from-state and a to-state. Unitless
        numbers are percentages of the icon's own size for x/y and degrees
        for rotate. Other supported units: px, vw, vh, rem, %.
     data-pop
        Pop in when the icon enters the viewport.
     data-pop="0.7"
        Pop in once the section's scroll progress reaches the threshold
        (used for the rider heading icons after the skater exits).
     data-spin="2"
        Continuous rotation of the inner <use> while the icon is in view.
        Speed is in "reference units": 1 unit ≈ 0.2° per 60 fps frame
        (= 12°/s). A negative value spins the other way.

   One scrubbed ScrollTrigger is created per section, spins are written with
   gsap.quickSetter on a delta-time ticker, an IntersectionObserver limits
   continuous animation to what is on screen, resize triggers a ScrollTrigger
   refresh, and under reduced motion nothing is created at all. */

import { gsap, ScrollTrigger } from '../lib/gsap.js';
import { qsa } from '../lib/dom.js';
import { prefersReducedMotion, onMotionChange } from '../lib/motion.js';

const SPIN_DEGREES_PER_SECOND = 12; // 0.2° per 60 fps frame × 60
const SECTION_SELECTOR = 'main section, #siteFooter, #playerMenu';
const DECOR_SELECTOR = '[data-fly], [data-pop], [data-spin]';

let vhProbe = null;

/* Read the viewport height from a CSS probe so JS `vh` travel matches the CSS
   sections: 100svh where supported (stable while mobile toolbars hide/show),
   falling back to 100vh on older browsers (the same fallback the sections
   use). window.innerHeight changes as the iOS toolbar collapses, which would
   otherwise desync the icons mid-scroll. */
function viewportUnit() {
  if (!vhProbe) {
    vhProbe = document.createElement('div');
    vhProbe.className = 'vh-probe';
    vhProbe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(vhProbe);
  }
  const height = vhProbe.getBoundingClientRect().height;
  return (height > 0 ? height : window.innerHeight) / 100;
}

/**
 * Parse a `data-fly` string into property segments.
 * @param {string} value e.g. "y:-220,220;x:0,10vw;rotate:135,-45"
 * @returns {Array<{prop: 'x'|'y'|'rotate', from: number, to: number, unit: string}>}
 */
function parseFly(value) {
  const segments = [];
  String(value || '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .forEach((part) => {
      const [rawProp, rawRange] = part.split(':').map((piece) => (piece || '').trim());
      if (!rawProp || !rawRange) return;
      const prop = rawProp.toLowerCase();
      if (!['x', 'y', 'rotate'].includes(prop)) return;
      const [fromRaw, toRaw] = rawRange.split(',').map((piece) => (piece || '').trim());
      if (fromRaw == null || toRaw == null) return;
      const fromMatch = /^(-?\d*\.?\d+)([a-z%]*)$/i.exec(fromRaw);
      const toMatch = /^(-?\d*\.?\d+)([a-z%]*)$/i.exec(toRaw);
      if (!fromMatch || !toMatch) return;
      const defaultUnit = prop === 'rotate' ? 'deg' : '%';
      const unit = (toMatch[2] || fromMatch[2] || defaultUnit).toLowerCase();
      segments.push({
        prop,
        from: Number(fromMatch[1]),
        to: Number(toMatch[1]),
        unit,
      });
    });
  return segments;
}

/** Resolve a unit-bearing value to the pixel value GSAP should receive. */
function unitValue(amount, unit) {
  if (unit === 'vw') return (amount * window.innerWidth) / 100;
  if (unit === 'vh') return amount * viewportUnit();
  if (unit === 'rem') {
    const rootSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return amount * rootSize;
  }
  return amount;
}

function pxUnit(unit) {
  return unit === 'vw' || unit === 'vh' || unit === 'rem' || unit === 'px' ? 'px' : '';
}

function spinTargetFor(el) {
  return el.querySelector('use') || el;
}

/* Symbols are centred in their viewBox. Compute the spin origin from the
   viewBox instead of measuring the element: GSAP falls back to the default
   300×150 SVG box when the host is display:none (e.g. the closed menu), which
   rotates the icon around the wrong point and clips it. */
function spinOriginFor(el) {
  const svg = el.tagName?.toLowerCase() === 'svg' ? el : el.ownerSVGElement || el.closest('svg');
  const box = svg?.viewBox?.baseVal;
  if (box && box.width > 0 && box.height > 0) {
    return `${box.x + box.width / 2} ${box.y + box.height / 2}`;
  }
  return null;
}

function parsePop(value) {
  if (value == null || value === '') return { mode: 'intersect', threshold: null };
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return { mode: 'progress', threshold: Math.min(1, Math.max(0, numeric)) };
  return { mode: 'intersect', threshold: null };
}

/**
 * Initialise the decoration engine.
 * @returns {{ refresh: () => void, destroy: () => void, isActive: () => boolean, getStats: () => object }}
 */
export function initDecor() {
  let context = null;
  let observer = null;
  let active = false;
  let destroyed = false;
  let tickerFn = null;
  let resizeController = null;
  let spinState = [];
  let paintedSections = [];
  let allPops = [];

  function collect() {
    const sections = qsa(SECTION_SELECTOR).filter((section) => section.querySelector(DECOR_SELECTOR));
    const flyMap = new Map();
    const progressPopMap = new Map();
    const spinList = [];
    const popItems = [];

    sections.forEach((section) => {
      const flyItems = [];
      const progressPops = [];
      qsa(DECOR_SELECTOR, section).forEach((el) => {
        const fly = parseFly(el.dataset.fly);
        if (fly.length) {
          const segments = fly.map((segment) => ({ ...segment }));
          const setters = segments.map((segment) => {
            if (segment.prop === 'rotate') return gsap.quickSetter(el, 'rotation', 'deg');
            if (segment.unit === '%') {
              return gsap.quickSetter(el, segment.prop === 'x' ? 'xPercent' : 'yPercent');
            }
            return gsap.quickSetter(el, segment.prop, pxUnit(segment.unit));
          });
          flyItems.push({ el, base: fly, segments, setters });
        }
        if (el.hasAttribute('data-pop')) {
          const pop = parsePop(el.dataset.pop);
          const item = { el, ...pop, popped: false };
          popItems.push(item);
          if (pop.mode === 'progress') progressPops.push(item);
        }
        if (el.hasAttribute('data-spin')) {
          const speed = Number(el.dataset.spin);
          if (Number.isFinite(speed) && speed !== 0) {
            const target = spinTargetFor(el);
            /* Deterministic varied start angles keep the composition alive
               without random numbers between page loads. */
            const startAngle = (spinList.length * 47 + 18) % 360;
            spinList.push({
              el,
              target,
              speed,
              angle: startAngle,
              inView: false,
              setter: gsap.quickSetter(target, 'rotation', 'deg'),
            });
          }
        }
      });
      if (flyItems.length) flyMap.set(section, flyItems);
      if (progressPops.length) progressPopMap.set(section, progressPops);
    });

    return { sections, flyMap, progressPopMap, spinList, popItems };
  }

  /* Travel amplitude is authored once in data-fly; responsive rules can
     shrink it around the same midpoint with --fly-scale (1 by default) so
     small-screen icons stay in their composed corners. */
  function scaleFlyItems(items) {
    items.forEach((item) => {
      const raw = parseFloat(getComputedStyle(item.el).getPropertyValue('--fly-scale'));
      const scale = Number.isFinite(raw) && raw > 0 ? raw : 1;
      item.segments.forEach((segment, index) => {
        const base = item.base[index];
        const mid = (base.from + base.to) / 2;
        segment.from = mid + (base.from - mid) * scale;
        segment.to = mid + (base.to - mid) * scale;
      });
    });
  }

  function paintFly(items, progress) {
    const t = Math.min(1, Math.max(0, progress));
    items.forEach(({ segments, setters }) => {
      segments.forEach((segment, index) => {
        const value = segment.from + (segment.to - segment.from) * t;
        setters[index](segment.unit === 'deg' || segment.unit === '%' ? value : unitValue(value, segment.unit));
      });
    });
  }

  function popIn(item) {
    if (item.popped) return;
    item.popped = true;
    gsap.to(item.el, {
      opacity: 1,
      scale: 1,
      duration: 0.62,
      ease: 'back.out(2)',
      overwrite: 'auto',
    });
  }

  function build() {
    if (active || destroyed || prefersReducedMotion()) return;
    active = true;

    context = gsap.context(() => {
      const { sections, flyMap, progressPopMap, spinList, popItems } = collect();
      spinState = spinList;
      allPops = popItems;
      paintedSections = [];

      /* Every pop icon starts hidden and scaled down. */
      popItems.forEach((item) => gsap.set(item.el, { opacity: 0, scale: 0.35 }));

      /* ---------- one scrubbed ScrollTrigger per section ---------- */
      sections.forEach((section) => {
        const flyItems = flyMap.get(section) || [];
        const progressPops = progressPopMap.get(section) || [];
        if (!flyItems.length && !progressPops.length) return;

        const entry = { section, flyItems, progressPops, proxy: { p: 0 } };
        paintedSections.push(entry);
        scaleFlyItems(flyItems);
        if (flyItems.length) paintFly(flyItems, 0);
        const { proxy } = entry;
        const paint = () => {
          paintFly(flyItems, proxy.p);
          progressPops.forEach((item) => {
            if (!item.popped && proxy.p >= item.threshold) popIn(item);
          });
        };
        gsap.to(proxy, {
          p: 1,
          ease: 'none',
          /* Paint from the tween's own update: ScrollTrigger's onUpdate fires
             before the 0.8 s scrub catches up, which would leave icons frozen
             at their start state after a jump scroll. */
          onUpdate: paint,
          scrollTrigger: {
            trigger: section,
            /* Sections pinned to the viewport (the hero stage) start their
               timeline at 'top top', so their composition is complete before
               any scrolling; everything else enters from the next fold. */
            start: section.dataset.decorStart || 'top bottom',
            end: 'bottom top',
            scrub: 0.8,
            invalidateOnRefresh: true,
            onRefresh: () => {
              scaleFlyItems(flyItems);
              paint();
            },
          },
        });
      });

      /* ---------- spin setup ---------- */
      spinList.forEach((spin) => {
        const origin = spinOriginFor(spin.el);
        gsap.set(
          spin.target,
          origin ? { svgOrigin: origin, rotation: spin.angle } : { transformOrigin: '50% 50%', rotation: spin.angle },
        );
        spin.setter(spin.angle);
      });

      /* One observer covers both continuous spins and viewport pops. */
      const popByEl = new Map(popItems.filter((item) => item.mode === 'intersect').map((item) => [item.el, item]));
      const spinByEl = new Map(spinList.map((spin) => [spin.el, spin]));
      observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            const el = entry.target;
            const spin = spinByEl.get(el);
            if (spin) spin.inView = entry.isIntersecting;
            const pop = popByEl.get(el);
            if (pop && entry.isIntersecting) popIn(pop);
          });
        },
        { rootMargin: '40px 0px', threshold: 0.01 },
      );
      new Set([...popByEl.keys(), ...spinByEl.keys()]).forEach((el) => observer.observe(el));

      /* ---------- delta-time ticker + quickSetter spin ---------- */
      tickerFn = (_time, deltaTime) => {
        const dt = Math.min(0.1, (deltaTime || 16.67) / 1000);
        spinList.forEach((spin) => {
          if (!spin.inView) return;
          const host = spin.el.closest('#playerMenu');
          if (host && (host.hidden || host.getAttribute('aria-hidden') === 'true')) return;
          spin.angle += spin.speed * SPIN_DEGREES_PER_SECOND * dt;
          spin.setter(spin.angle);
        });
      };
      gsap.ticker.add(tickerFn);

      /* ---------- refresh on resize / orientation change ---------- */
      resizeController = new AbortController();
      let raf = 0;
      let lastWidth = window.innerWidth;
      let lastHeight = window.innerHeight;
      const scheduleRefresh = () => {
        const width = window.innerWidth;
        const height = window.innerHeight;
        const widthChanged = width !== lastWidth;
        const heightChanged = height !== lastHeight;
        lastWidth = width;
        lastHeight = height;
        /* Touch browsers fire resize when the URL bar collapses (height only).
           Sections use svh and JS travel reads the same probe, so nothing has
           moved; refreshing would only make the artwork jump. Real resize and
           orientation changes alter the width and still refresh. */
        const touchOnlyHeight =
          !widthChanged && heightChanged && window.matchMedia('(hover: none), (pointer: coarse)').matches;
        if (touchOnlyHeight) return;
        if (raf) cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          raf = 0;
          ScrollTrigger.refresh();
        });
      };
      window.addEventListener('resize', scheduleRefresh, { signal: resizeController.signal });
      window.addEventListener('orientationchange', scheduleRefresh, { signal: resizeController.signal });
    }, document.body);
  }

  function teardown() {
    if (!active) return;
    active = false;
    if (tickerFn) {
      gsap.ticker.remove(tickerFn);
      tickerFn = null;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    resizeController?.abort();
    resizeController = null;
    if (context) {
      context.revert();
      context = null;
    }
    /* Belt and braces: no inline transform/opacity may survive teardown. */
    qsa(DECOR_SELECTOR).forEach((el) => {
      gsap.set(el, { clearProps: 'all' });
      const use = el.querySelector('use');
      if (use) gsap.set(use, { clearProps: 'all' });
    });
    spinState = [];
    paintedSections = [];
    allPops = [];
  }

  const evaluate = () => {
    if (prefersReducedMotion()) teardown();
    else build();
  };
  const unsubscribeMotion = onMotionChange(evaluate);
  evaluate();

  return {
    /** Refresh ScrollTrigger measurements (called on resize and after late layout). */
    refresh: () => {
      if (active) ScrollTrigger.refresh();
    },
    /** True while the motion-enabled engine is running. */
    isActive: () => active,
    /** Lightweight diagnostics for the browser tests. */
    getStats: () => ({
      active,
      sections: paintedSections.length,
      fly: paintedSections.reduce((sum, entry) => sum + entry.flyItems.length, 0),
      pops: allPops.length,
      spins: spinState.length,
    }),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsubscribeMotion();
      teardown();
      vhProbe?.remove();
      vhProbe = null;
    },
  };
}
