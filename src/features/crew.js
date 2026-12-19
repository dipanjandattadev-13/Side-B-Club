/* SIDE B CLUB — crew fanned-deck carousel (src/features/crew.js).
   Mouse/touch/pen drag with capture cleanup, keyboard arrows/Home/End,
   prev/next buttons, inert inactive slides, and video playback only for the
   active slide while the section is visible, the tab is visible and motion
   is allowed. No autoplay attribute is ever set, and every clip carries the
   PiP / remote-playback opt-outs. */

import { el, clear } from '../lib/dom.js';
import { applyImage, seedEntry } from '../lib/media.js';
import { gsap, ScrollTrigger } from '../lib/gsap.js';
import { prefersReducedMotion, onMotionChange } from '../lib/motion.js';

const ANCHORS = [
  { x: 0, s: 1, o: 1 },
  { x: 51.2, s: 0.84, o: 1 },
  { x: 76.8, s: 0.76, o: 0.24 },
  { x: 104, s: 0.7, o: 0 },
];

function fan(amount) {
  const k = Math.min(Math.floor(amount), ANCHORS.length - 2);
  const t = amount - k;
  const A = ANCHORS[k];
  const B = ANCHORS[k + 1];
  return {
    x: A.x + (B.x - A.x) * t,
    s: A.s + (B.s - A.s) * t,
    o: A.o + (B.o - A.o) * t,
  };
}

/** Shortest signed distance between a card index and the current position. */
function wrapOffset(value, count) {
  return ((((value + count / 2) % count) + count) % count) - count / 2;
}

const CARD_SIZES = '(max-width:600px) 88vw, 40vw';

function videoMarkup(member, media) {
  const videoEntry = member.videoSlot ? media.get(member.videoSlot) : seedEntry(member.videoSlot);
  const posterEntry = media.get(member.mediaSlot);
  const video = document.createElement('video');
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = prefersReducedMotion() ? 'none' : 'metadata';
  video.setAttribute('muted', '');
  video.setAttribute('playsinline', '');
  video.setAttribute('width', String(videoEntry.width || 720));
  video.setAttribute('height', String(videoEntry.height || 1280));
  /* Decorative ambient clip: never a pointer/keyboard/PiP target. The poster
     (first frame) is the only thing shown under reduced motion. */
  video.setAttribute('disablepictureinpicture', '');
  video.setAttribute('disableremoteplayback', '');
  video.setAttribute('controlslist', 'nodownload noremoteplayback');
  video.setAttribute('tabindex', '-1');
  video.setAttribute('aria-hidden', 'true');
  video.poster = posterEntry.src || '';
  video.src = videoEntry.src;
  return video;
}

export function initCrew({
  section,
  deck,
  titleSet,
  indexEl,
  totalEl,
  kindEl,
  caption,
  prevBtn,
  nextBtn,
  members = [],
  media,
}) {
  if (!section || !deck || !members.length || !media) return { destroy() {} };

  const n = members.length;
  const controller = new AbortController();
  const { signal } = controller;
  const cards = [];
  const titleEls = [];
  const videos = new Map();

  clear(deck);
  if (titleSet) clear(titleSet);

  members.forEach((member, index) => {
    const mediaNode = [];
    if (member.kind === 'video' && member.videoSlot) {
      const video = videoMarkup(member, media);
      videos.set(index, video);
      mediaNode.push(video);
    } else {
      const img = el('img');
      applyImage(img, media.get(member.mediaSlot), { alt: member.alt, sizes: CARD_SIZES });
      // A native image drag would cancel the pointer stream mid-swipe.
      img.draggable = false;
      mediaNode.push(img);
    }

    const item = el(
      'div',
      {
        class: 'crew-card',
        role: 'group',
        'aria-roledescription': 'slide',
        'aria-label': `${index + 1} of ${n}: ${member.name}, ${member.profileLabel}`,
        dataset: { member: String(index) },
      },
      mediaNode,
    );
    deck.appendChild(item);
    cards.push(item);

    if (titleSet) {
      const title = el('p', { class: 'crew-title', 'aria-hidden': 'true', text: member.name });
      titleSet.appendChild(title);
      titleEls.push(title);
    }
  });

  if (totalEl) totalEl.textContent = String(n).padStart(2, '0');

  const tilts = cards.map((_, index) => ((index * 37) % 15) - 7);
  const wrap = (value) => wrapOffset(value, n);

  let pos = 0;
  let active = -1;
  let dragging = false;
  let dragPointerId = null;
  let startX = 0;
  let startPos = 0;
  let lastX = 0;
  let lastT = 0;
  let velocity = 0;
  let touchId = null;
  let touchStartX = 0;
  let touchStartY = 0;
  let touchMode = null;
  let sectionVisible = true;
  let destroyed = false;
  const turn = { v: 0 };
  let turnTween = null;

  function paint() {
    const vw = document.documentElement.clientWidth || window.innerWidth;
    cards.forEach((card, index) => {
      const d = wrap(index - pos);
      const m = fan(Math.min(Math.abs(d), 3));
      const dir = d < 0 ? -1 : 1;
      card.style.transform = `translate3d(${((dir * m.x * vw) / 100).toFixed(2)}px,0,0) rotate(${tilts[index]}deg) scale(${m.s})`;
      card.style.opacity = m.o.toFixed(3);
      card.style.zIndex = String(50 - Math.round(Math.abs(d) * 10));
    });
  }

  function syncVideos() {
    if (destroyed) return;
    const reduced = prefersReducedMotion();
    if (reduced) {
      /* Reduced motion: posters (first frames) only, no video data loaded. */
      videos.forEach((video) => {
        if (!video.paused) video.pause();
        if (video.getAttribute('preload') !== 'none') video.preload = 'none';
      });
      return;
    }
    const allowed = sectionVisible && !document.hidden && !dragging;
    videos.forEach((video, index) => {
      if (video.getAttribute('preload') === 'none') video.preload = 'metadata';
      const shouldPlay = allowed && index === active;
      if (shouldPlay) {
        if (video.paused) {
          const attempt = video.play();
          if (attempt && typeof attempt.catch === 'function') attempt.catch(() => {});
        }
      } else if (!video.paused) {
        video.pause();
      }
    });
  }

  function setActive(index) {
    const next = ((index % n) + n) % n;
    if (next === active) return;
    active = next;
    cards.forEach((card, cardIndex) => {
      const mine = cardIndex === active;
      card.classList.toggle('is-active', mine);
      card.setAttribute('aria-hidden', String(!mine));
      if (mine) card.removeAttribute('inert');
      else card.setAttribute('inert', '');
    });
    titleEls.forEach((title, titleIndex) => title.classList.toggle('is-active', titleIndex === active));
    if (indexEl) indexEl.textContent = String(active + 1).padStart(2, '0');
    if (kindEl) kindEl.textContent = members[active].profileLabel;
    if (caption)
      caption.textContent = `${members[active].name}. ${members[active].profileLabel}. ${active + 1} of ${n}.`;
    syncVideos();
  }

  function killTurn() {
    if (turnTween) {
      turnTween.kill();
      turnTween = null;
    }
  }

  function moveTo(target) {
    killTurn();
    if (prefersReducedMotion() || dragging) {
      pos = target;
      paint();
      setActive(Math.round(pos));
      return;
    }
    turn.v = pos;
    turnTween = gsap.to(turn, {
      v: target,
      duration: 0.8,
      ease: 'power3.out',
      overwrite: true,
      onUpdate() {
        pos = turn.v;
        paint();
      },
      onComplete() {
        turnTween = null;
        pos = target;
        paint();
        setActive(Math.round(pos));
      },
    });
  }

  function step(delta) {
    moveTo(Math.round(pos) + delta);
  }

  function goTo(index) {
    const base = Math.round(pos);
    const delta = wrap(index - base);
    moveTo(base + delta);
  }

  paint();
  setActive(0);

  prevBtn?.addEventListener('click', () => step(-1), { signal });
  nextBtn?.addEventListener('click', () => step(1), { signal });

  deck.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        step(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        step(1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        goTo(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        goTo(n - 1);
      }
    },
    { signal },
  );

  function beginDrag(clientX) {
    dragging = true;
    startX = clientX;
    startPos = pos;
    lastX = clientX;
    lastT = performance.now();
    velocity = 0;
    section.classList.add('is-dragging');
    killTurn();
    syncVideos();
  }

  function updateDrag(clientX) {
    const now = performance.now();
    const dt = Math.max(1, now - lastT);
    const dx = clientX - lastX;
    if (dx !== 0) {
      // Smoothed velocity in px/ms, used to recognise a quick flick.
      // Resting the finger before moving again starts a fresh measurement.
      if (dt > 80) velocity = 0;
      velocity = velocity * 0.55 + (dx / dt) * 0.45;
      lastX = clientX;
      lastT = now;
    } else if (now - lastT > 80) {
      velocity = 0;
    }
    const perCard = Math.max(150, document.documentElement.clientWidth * 0.26);
    pos = startPos - (clientX - startX) / perCard;
    paint();
    setActive(Math.round(pos));
  }

  /* Where a release should settle: a quick flick advances one card even when
     the finger travelled a short distance; otherwise snap to the nearest. */
  function dragTarget() {
    const offset = pos - startPos;
    // Holding the finger still before lifting is not a flick.
    const stalled = performance.now() - lastT > 90;
    const flicked = !stalled && Math.abs(velocity) > 0.35 && Math.abs(offset) > 0.05;
    if (!flicked) return Math.round(pos);
    const base = Math.round(startPos);
    return offset > 0 ? Math.max(Math.round(pos), base + 1) : Math.min(Math.round(pos), base - 1);
  }

  function releaseDrag(settle, target) {
    if (!dragging) return;
    dragging = false;
    section.classList.remove('is-dragging');
    if (dragPointerId != null) {
      try {
        deck.releasePointerCapture?.(dragPointerId);
      } catch {
        /* already released */
      }
      dragPointerId = null;
    }
    if (settle) moveTo(target ?? Math.round(pos));
    else {
      killTurn();
      setActive(Math.round(pos));
      syncVideos();
    }
  }

  /* ---- mouse / pen: pointer events ---- */
  deck.addEventListener(
    'pointerdown',
    (event) => {
      // Touch is handled with Touch Events below: browsers cancel pointer
      // streams as soon as any scroll takes over, which made swipes flaky.
      if (event.pointerType === 'touch') return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      dragPointerId = event.pointerId;
      beginDrag(event.clientX);
      try {
        deck.setPointerCapture?.(event.pointerId);
      } catch {
        /* unsupported */
      }
    },
    { signal },
  );

  deck.addEventListener(
    'pointermove',
    (event) => {
      if (!dragging || event.pointerId !== dragPointerId) return;
      updateDrag(event.clientX);
    },
    { signal },
  );

  deck.addEventListener(
    'pointerup',
    (event) => {
      if (event.pointerId !== dragPointerId) return;
      const target = dragTarget();
      releaseDrag(true, target);
    },
    { signal },
  );
  deck.addEventListener(
    'pointercancel',
    (event) => {
      if (event.pointerId !== dragPointerId) return;
      releaseDrag(true, dragTarget());
    },
    { signal },
  );
  deck.addEventListener(
    'lostpointercapture',
    (event) => {
      if (!dragging || event.pointerId !== dragPointerId) return;
      const target = dragTarget();
      dragPointerId = null;
      releaseDrag(true, target);
    },
    { signal },
  );

  /* ---- touch: Touch Events with a direction lock ----
     A touch that starts on the deck stays "pending" until the finger has
     clearly moved horizontally (then it drags the cards) or vertically (then
     the page scrolls and the deck ignores the rest of that gesture). Only the
     horizontal drag prevents the default and stops propagation, so Lenis and
     the browser keep scrolling the page smoothly everywhere else. */
  function findTouch(list) {
    for (let index = 0; index < list.length; index += 1) {
      if (list[index].identifier === touchId) return list[index];
    }
    return null;
  }

  deck.addEventListener(
    'touchstart',
    (event) => {
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      touchId = touch.identifier;
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      touchMode = 'pending';
    },
    { signal, passive: true },
  );

  deck.addEventListener(
    'touchmove',
    (event) => {
      if (touchId == null) return;
      const touch = findTouch(event.touches);
      if (!touch) return;
      if (touchMode === 'pending') {
        const dx = touch.clientX - touchStartX;
        const dy = touch.clientY - touchStartY;
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.15) {
          touchMode = 'drag';
          // Anchor at the current point rather than the touchstart: the
          // direction-lock distance must not read as a sudden flick.
          beginDrag(touch.clientX);
        } else {
          touchMode = 'scroll';
          return;
        }
      }
      if (touchMode !== 'drag') return;
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      updateDrag(touch.clientX);
    },
    { signal, passive: false },
  );

  function finishTouch(event) {
    if (touchId == null) return;
    for (let index = 0; index < event.touches.length; index += 1) {
      if (event.touches[index].identifier === touchId) return;
    }
    const wasDrag = touchMode === 'drag';
    touchId = null;
    touchMode = null;
    if (!wasDrag || !dragging) return;
    releaseDrag(true, dragTarget());
  }
  deck.addEventListener('touchend', finishTouch, { signal, passive: true });
  deck.addEventListener('touchcancel', finishTouch, { signal, passive: true });

  const onResize = () => {
    if (dragging) {
      dragPointerId = null;
      releaseDrag(false);
    }
    touchId = null;
    touchMode = null;
    paint();
  };
  window.addEventListener('resize', onResize, { passive: true, signal });

  const onVisibility = () => syncVideos();
  document.addEventListener('visibilitychange', onVisibility, { signal });

  let observer = null;
  if (typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        sectionVisible = Boolean(entry?.isIntersecting);
        syncVideos();
      },
      { threshold: 0.05 },
    );
    observer.observe(section);
  }

  let linesTrigger = null;
  if (!prefersReducedMotion()) {
    linesTrigger = ScrollTrigger.create({
      trigger: section,
      start: 'top 70%',
      once: true,
      onEnter: () => section.classList.add('is-inview'),
    });
  } else {
    section.classList.add('is-inview');
  }

  const unsubscribeMotion = onMotionChange((reduced) => {
    if (reduced) {
      killTurn();
      pos = active;
      section.classList.add('is-inview');
      paint();
      setActive(active);
    } else if (!linesTrigger) {
      linesTrigger = ScrollTrigger.create({
        trigger: section,
        start: 'top 70%',
        once: true,
        onEnter: () => section.classList.add('is-inview'),
      });
    }
    syncVideos();
  });

  syncVideos();

  return {
    goTo,
    step,
    getActive: () => active,
    getVideos: () => Array.from(videos.values()),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsubscribeMotion();
      killTurn();
      observer?.disconnect();
      linesTrigger?.kill();
      controller.abort();
      videos.forEach((video) => video.pause());
      section.classList.remove('is-dragging');
    },
  };
}
