/* SIDE B CLUB — scroll choreography and title reveals (src/features/choreography.js).
   All scroll-driven animation lives in one GSAP context. When the visitor
   prefers reduced motion (at load or live), the context is reverted so every
   inline transform, tween and ScrollTrigger is removed; nothing is registered
   until the motion check has passed. */

import { gsap, ScrollTrigger } from '../lib/gsap.js';
import { qs, qsa } from '../lib/dom.js';
import { prefersReducedMotion, onMotionChange } from '../lib/motion.js';

/* Split .split-target text into word/char spans (once), preserving the text
   for assistive tech with a visually hidden label inside the .split-lines
   container while the decorative character spans are hidden. A hidden span is
   used instead of aria-label because aria-label is not allowed on plain <p>
   elements without a role. */
export function splitTitles(scope = document) {
  qsa('.split-lines', scope).forEach((container) => {
    if (container.querySelector(':scope > .split-label')) return;
    const label = document.createElement('span');
    label.className = 'sr-only split-label';
    label.textContent = container.textContent.replace(/\s+/g, ' ').trim();
    container.prepend(label);
  });
  qsa('.split-target', scope).forEach((target) => {
    if (target.dataset.split === 'true') return;
    const text = target.textContent || '';
    target.textContent = '';
    target.setAttribute('aria-hidden', 'true');
    text.split(/(\s+)/).forEach((chunk) => {
      if (!chunk) return;
      if (/^\s+$/.test(chunk)) {
        target.appendChild(document.createTextNode(' '));
        return;
      }
      const word = document.createElement('span');
      word.className = 'word';
      Array.from(chunk).forEach((char) => {
        const span = document.createElement('span');
        span.className = 'ch';
        span.textContent = char;
        word.appendChild(span);
      });
      target.appendChild(word);
    });
    target.dataset.split = 'true';
  });
  qsa('.split-lines', scope).forEach((container) => {
    /* Titles stay hidden in CSS until the split is complete. */
    if (container.querySelector('.split-target[data-split="true"]') || !container.querySelector('.split-target')) {
      container.classList.add('is-split');
    }
  });
}

export function initChoreography() {
  let context = null;
  let destroyed = false;

  function paintRider(progress) {
    const track = qs('#riderTrack');
    if (!track) return;
    const vw = window.innerWidth;
    // Phones use a narrower portrait figure and a shorter travel so the skater
    // stays in frame; wider viewports keep the full ride across the section.
    const narrow = window.matchMedia('(max-width: 600px)').matches;
    const x = narrow ? -0.17 + progress * 0.62 : -0.32 + progress * 1.4;
    const rotation = narrow ? (progress - 0.5) * 3 : (progress - 0.5) * 4;
    gsap.set(track, { x: x * vw, rotation });
  }

  function build() {
    if (context || destroyed || prefersReducedMotion()) return;

    context = gsap.context(() => {
      /* ---------- hero clip window ---------- */
      const heroVisual = qs('#heroVisual');
      if (heroVisual) {
        ScrollTrigger.create({
          trigger: '.hero',
          start: 'top top',
          end: 'bottom bottom',
          scrub: 0.4,
          onUpdate: (self) => heroVisual.style.setProperty('--p', self.progress.toFixed(4)),
        });
      }

      /* ---------- title character reveals ---------- */
      qsa('.split-target').forEach((target) => {
        const chars = qsa('.ch', target);
        if (!chars.length) return;
        /* The decorative char spans sit inside an aria-hidden target; the
           text lives in the .split-label sr-only span inside the .split-lines
           container, so screen readers never hear letters twice or in a
           broken order. */
        gsap.set(chars, { yPercent: 45, opacity: 0 });
        ScrollTrigger.create({
          trigger: target.closest('h1, h2, h3, p, li') || target,
          start: 'top 92%',
          once: true,
          onEnter: () => {
            gsap.to(chars, {
              yPercent: 0,
              opacity: 1,
              duration: 0.7,
              ease: 'power3.out',
              stagger: 0.018,
              overwrite: true,
            });
          },
        });
      });

      /* ---------- rider travel + backdrop parallax ---------- */
      const riderSection = qs('.rider');
      if (riderSection && qs('#riderTrack')) {
        paintRider(0);
        ScrollTrigger.create({
          trigger: riderSection,
          start: 'top 85%',
          end: 'bottom 15%',
          invalidateOnRefresh: true,
          onUpdate: (self) => paintRider(self.progress),
          onRefresh: (self) => paintRider(self.progress),
        });
      }

      /* ---------- duo portraits cross over ---------- */
      const duo = qs('.duo');
      if (duo) {
        const left = qs('.duo-card--left', duo);
        const right = qs('.duo-card--right', duo);
        if (left && right) {
          const common = { trigger: duo, start: 'top bottom', end: 'bottom top', scrub: 0.7 };
          gsap.fromTo(
            left,
            { yPercent: 46, x: '9vw', rotate: 8 },
            {
              yPercent: -46,
              x: '-9vw',
              rotate: -11,
              ease: 'none',
              scrollTrigger: { ...common },
            },
          );
          gsap.fromTo(
            right,
            { yPercent: -46, x: '-9vw', rotate: -9 },
            {
              yPercent: 46,
              x: '9vw',
              rotate: 7,
              ease: 'none',
              scrollTrigger: { ...common },
            },
          );
        }
      }

      /* Decoration fly/pop/spin lives in features/decor.js (data-driven). */
    }, document.body);
  }

  function teardown() {
    if (context) {
      context.revert();
      context = null;
    }
    const heroVisual = qs('#heroVisual');
    if (heroVisual) heroVisual.style.removeProperty('--p');
    const track = qs('#riderTrack');
    if (track) gsap.set(track, { clearProps: 'transform' });
  }

  const evaluate = () => {
    if (prefersReducedMotion()) teardown();
    else build();
  };
  const unsubscribeMotion = onMotionChange(evaluate);
  evaluate();

  return {
    refresh: () => ScrollTrigger.refresh(),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsubscribeMotion();
      teardown();
    },
  };
}
