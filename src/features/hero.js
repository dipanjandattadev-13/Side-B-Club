/* SIDE B CLUB — homepage entrance (src/features/hero.js).
   Once features/loader.js releases the document (`sideb:ready`), the hero
   itself is the entrance: the logo springs down into the topbar, the Menu and
   Explore collection pills slide in, the hero clip window grows from a small
   centred window to its resting size while the decoration icons pop in one by
   one. The scroll-driven clip expansion stays on the choreography timeline;
   reduced motion leaves every element static in its final state. */

import { gsap } from '../lib/gsap.js';
import { qs, qsa } from '../lib/dom.js';
import { prefersReducedMotion, onMotionChange } from '../lib/motion.js';

export function initHeroEntrance() {
  const logo = qs('#siteHeader .logo');
  const menuBtn = qs('#menuOpenBtn');
  const cta = qs('#collectionCta');
  const visual = qs('#heroVisual');
  const decos = qsa('.hero-deco');
  const pills = [menuBtn, cta].filter(Boolean);
  let timeline = null;
  let played = false;
  let animated = false;
  let destroyed = false;

  function setInitial() {
    if (prefersReducedMotion()) return;
    if (logo) gsap.set(logo, { y: -96, scale: 0.5, opacity: 0 });
    if (menuBtn) gsap.set(menuBtn, { x: -26, y: -10, scale: 0.85, opacity: 0 });
    if (cta) gsap.set(cta, { x: 26, y: -10, scale: 0.85, opacity: 0 });
    if (visual) gsap.set(visual, { scale: 0.52 });
    if (decos.length) gsap.set(decos, { opacity: 0, scale: 0.3 });
  }

  /* Remove every entrance-only inline style after the timeline settles so the
     pills' CSS hover/active transforms work again. Only the entrance's own
     opacity/scale are cleared from the deco icons, leaving the decor engine's
     fly/spin transforms intact. Under reduced motion nothing was set at all. */
  function clearAnimProps() {
    [logo, menuBtn, cta, visual].forEach((el) => {
      if (el) gsap.set(el, { clearProps: 'transform,opacity' });
    });
    if (animated && decos.length) gsap.set(decos, { clearProps: 'opacity,scale' });
  }

  function play() {
    if (played || destroyed) return;
    played = true;
    if (prefersReducedMotion()) {
      clearAnimProps();
      return;
    }
    animated = true;
    timeline = gsap.timeline({
      defaults: { ease: 'power3.out' },
      onComplete: clearAnimProps,
    });
    if (logo) {
      timeline.to(logo, { y: 0, scale: 1, opacity: 1, duration: 0.95, ease: 'back.out(1.6)' }, 0);
    }
    if (visual) {
      timeline.to(visual, { scale: 1, duration: 1.25, ease: 'power3.out' }, 0.02);
    }
    if (decos.length) {
      timeline.to(decos, { opacity: 1, scale: 1, duration: 0.62, ease: 'back.out(2)', stagger: 0.075 }, 0.22);
    }
    if (pills.length) {
      timeline.to(
        pills,
        { x: 0, y: 0, scale: 1, opacity: 1, duration: 0.55, ease: 'back.out(1.6)', stagger: 0.08 },
        0.34,
      );
    }
  }

  setInitial();

  const onReady = () => play();
  document.addEventListener('sideb:ready', onReady, { once: true });

  const unsubscribeMotion = onMotionChange((reduced) => {
    if (reduced) {
      timeline?.kill();
      timeline = null;
      played = true;
      clearAnimProps();
    }
  });

  return {
    play,
    isPlayed: () => played,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      document.removeEventListener('sideb:ready', onReady);
      unsubscribeMotion();
      timeline?.kill();
      clearAnimProps();
    },
  };
}
