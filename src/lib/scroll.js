/* SIDE B CLUB — smooth scroll (Lenis) + anchor navigation + scroll progress
   line (src/lib/scroll.js).

   Lenis exists only while motion is allowed; a live preference change
   destroys it and falls back to native scrolling. Anchor clicks move focus to
   the destination for keyboard users and keep the URL hash shareable. The
   fixed progress line at the top of the page is driven from the same scroll
   position (Lenis while active, native scroll otherwise). `lock()` / `unlock()`
   pause page scrolling while the menu or a dialog is open. */

import Lenis from 'lenis';
import { gsap, ScrollTrigger } from './gsap.js';
import { qs } from './dom.js';
import { prefersReducedMotion, onMotionChange } from './motion.js';
import { isSafeUrl } from '../../shared/url.js';

let lenis = null;
let tickerFn = null;
let destroyed = false;
let locks = 0;

function setProgress(progress) {
  const bar = qs('.scroll-progress');
  if (!bar) return;
  const clamped = Math.min(1, Math.max(0, Number(progress) || 0));
  bar.style.setProperty('--scroll-progress', clamped.toFixed(4));
}

function updateProgressFromWindow() {
  const doc = document.documentElement;
  const max = Math.max(1, doc.scrollHeight - window.innerHeight);
  setProgress(window.scrollY / max);
}

function createLenis() {
  if (lenis || destroyed || prefersReducedMotion()) return;
  lenis = new Lenis({
    lerp: 0.09,
    smoothWheel: true,
    wheelMultiplier: 1,
    /* Touch devices: the page follows the finger 1:1 while dragging and
       Lenis eases the release inertia, so phones get the same smooth scroll
       as desktop wheels. Horizontal drags (the crew deck) opt out by
       stopping the touch event before it reaches Lenis. */
    syncTouch: true,
    syncTouchLerp: 0.085,
    touchMultiplier: 1.25,
    touchInertiaExponent: 1.5,
    /* The crew deck owns horizontal swipes on touch: vertical swipes over it
       scroll natively (touch-action: pan-y), horizontal ones turn the cards. */
    prevent: (node) => typeof node.closest === 'function' && Boolean(node.closest('.crew-deck')),
  });
  lenis.on('scroll', (event) => {
    ScrollTrigger.update();
    if (event && typeof event.progress === 'number') setProgress(event.progress);
    else updateProgressFromWindow();
  });
  tickerFn = (time) => lenis?.raf(time * 1000);
  gsap.ticker.add(tickerFn);
  gsap.ticker.lagSmoothing(0);
  if (locks > 0) lenis.stop();
}

function destroyLenis() {
  if (tickerFn) {
    gsap.ticker.remove(tickerFn);
    tickerFn = null;
  }
  if (lenis) {
    lenis.destroy();
    lenis = null;
  }
}

function focusTarget(target) {
  if (!target) return;
  const isFocusable = target.matches?.('a[href], button, input, select, textarea, [tabindex]');
  if (!isFocusable) {
    target.setAttribute('tabindex', '-1');
    target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
  }
  try {
    target.focus({ preventScroll: true });
  } catch {
    /* noop */
  }
}

export function initScroll() {
  const controller = new AbortController();
  const { signal } = controller;
  destroyed = false;
  locks = 0;

  const evaluateMotion = () => {
    if (prefersReducedMotion()) destroyLenis();
    else createLenis();
    updateProgressFromWindow();
  };
  const unsubscribeMotion = onMotionChange(evaluateMotion);
  evaluateMotion();

  window.addEventListener('scroll', updateProgressFromWindow, { passive: true, signal });
  window.addEventListener('resize', updateProgressFromWindow, { passive: true, signal });

  function scrollToTarget(target, { updateHash = true } = {}) {
    if (!target) return;
    const hash = target.id ? `#${target.id}` : '';
    const top = target.getBoundingClientRect().top + window.scrollY;
    if (updateHash && hash && window.location.hash !== hash) {
      try {
        history.pushState(null, '', hash);
      } catch {
        /* file: or sandboxed */
      }
    }
    if (lenis && !prefersReducedMotion()) {
      lenis.scrollTo(top, {
        duration: 1.15,
        onComplete: () => focusTarget(target),
      });
    } else {
      window.scrollTo({ top, behavior: 'auto' });
      focusTarget(target);
    }
  }

  function navigate(target) {
    if (typeof target !== 'string' || !target) return;
    if (target.startsWith('#')) {
      if (!/^#[A-Za-z0-9_-]+$/.test(target)) return;
      const node = document.getElementById(target.slice(1));
      if (node) scrollToTarget(node);
      return;
    }
    if (isSafeUrl(target, { allowHash: false, allowMailto: true })) {
      if (target.startsWith('mailto:')) window.location.href = target;
      else window.location.assign(target);
    }
  }

  document.addEventListener(
    'click',
    (event) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link = event.target.closest?.('a[href^="#"]');
      if (!link) return;
      const hash = link.getAttribute('href');
      if (!hash || hash === '#' || !/^#[A-Za-z0-9_-]+$/.test(hash)) return;
      const target = document.getElementById(hash.slice(1));
      if (!target) return;
      event.preventDefault();
      scrollToTarget(target);
    },
    { signal },
  );

  const refresh = () => {
    if (!destroyed) {
      ScrollTrigger.refresh();
      updateProgressFromWindow();
    }
  };
  window.addEventListener('load', refresh, { once: true, signal });
  if (document.fonts?.ready) document.fonts.ready.then(refresh).catch(() => {});

  return {
    scrollToTarget,
    navigate,
    /** Pause page scrolling (menu overlay, modal dialog). Reference counted. */
    lock() {
      locks += 1;
      document.documentElement.classList.add('is-scroll-locked');
      lenis?.stop();
    },
    /** Resume page scrolling once every lock is released. */
    unlock() {
      locks = Math.max(0, locks - 1);
      if (locks === 0) {
        document.documentElement.classList.remove('is-scroll-locked');
        lenis?.start();
      }
    },
    getLenis: () => lenis,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      controller.abort();
      unsubscribeMotion();
      destroyLenis();
      locks = 0;
    },
  };
}
