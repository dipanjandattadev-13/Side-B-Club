/* SIDE B CLUB — cassette-player section menu (src/features/menu.js).
   Deterministic state machine: closed -> opening -> open -> closing -> closed.
   Competing timelines are cancelled and guarded by a sequence token, so rapid
   toggling always converges. Focus enters only after the open transition,
   stays trapped inside, and returns to the opener on close. No setTimeout.

   Open choreography: the tapes start folded and stacked vertically inside the
   centre player cassette, then fan out to their horizontal deck slots. Picking
   a tape fades the other tapes out before the menu closes and navigates.

   Each tape card is an outer <button> (stable hit area, driven only by GSAP)
   wrapping a .tape-inner element that owns the CSS hover/focus lift, so the
   pointer never chases a moving target. The menu tint attribute (data-tint)
   mirrors the active tape theme for styling hooks and tests. */

import { gsap } from '../lib/gsap.js';
import { prefersReducedMotion, onMotionChange } from '../lib/motion.js';
import { focusableIn } from '../lib/dom.js';
import { setTapeArt } from '../art/mount.js';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const MENU_THEMES = ['blue', 'yellow', 'green', 'orange'];

export function initMenu({ menu, button, label, closeButton, onNavigate, onOpen, onClose }) {
  if (!menu || !button) return { destroy() {} };

  const header = document.querySelector('.topbar');
  const background = Array.from(document.querySelectorAll('main, .site-foot, .skip-link'));
  const cards = Array.from(menu.querySelectorAll('.tape-card'));
  const decos = Array.from(menu.querySelectorAll('.menu-deco'));
  const player = menu.querySelector('.player-body');
  const shop = menu.querySelector('.menu-shop');
  const logo = menu.querySelector('.menu-logo');
  const controller = new AbortController();
  const { signal } = controller;

  const machine = {
    phase: 'closed',
    timeline: null,
    seq: 0,
    lastFocus: null,
    pendingNav: null,
    theme: 'blue',
  };

  cards.forEach((card) => {
    const theme = MENU_THEMES.includes(card.dataset.tapeTheme) ? card.dataset.tapeTheme : 'blue';
    card.dataset.tapeTheme = theme;
    setTapeArt(card, theme);
  });

  function visibleCards() {
    return cards.filter((card) => !card.hidden);
  }

  function applyTheme(theme) {
    const next = MENU_THEMES.includes(theme) ? theme : 'blue';
    machine.theme = next;
    menu.dataset.menuTheme = next;
    menu.dataset.tint = next;
  }

  function setBackgroundInert(value) {
    background.forEach((node) => {
      node.inert = value;
    });
  }

  function cancelTimeline() {
    machine.seq += 1;
    if (machine.timeline) {
      machine.timeline.kill();
      machine.timeline = null;
    }
  }

  function firstVisibleCard() {
    return visibleCards()[0] || null;
  }

  function usableOpener() {
    const candidate = machine.lastFocus;
    if (
      candidate instanceof HTMLElement &&
      document.contains(candidate) &&
      candidate.matches(FOCUSABLE) &&
      !candidate.closest('[inert]')
    ) {
      return candidate;
    }
    return button;
  }

  function clearCardProps() {
    visibleCards().forEach((card) => {
      gsap.set(card, { clearProps: 'transform,opacity,visibility,zIndex' });
    });
  }

  function clearOpenProps() {
    clearCardProps();
    decos.forEach((node) => gsap.set(node, { clearProps: 'transform,opacity,visibility' }));
    if (player) gsap.set(player, { clearProps: 'transform,opacity,visibility' });
  }

  /* Folded stack origin: the visual centre of the vertical player cassette
     (or the lower centre of the viewport when the player is hidden). */
  function stackOrigins(list) {
    clearCardProps();
    const playerRect = player ? player.getBoundingClientRect() : null;
    const hasPlayer = playerRect && playerRect.width > 0 && playerRect.height > 0;
    const originX = hasPlayer ? playerRect.left + playerRect.width / 2 : window.innerWidth / 2;
    const originY = hasPlayer ? playerRect.top + playerRect.height / 2 : window.innerHeight * 0.82;
    const count = list.length;
    return list.map((card, index) => {
      const rect = card.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const stackGap = Math.min(16, rect.height * 0.09);
      return {
        x: originX - cx,
        y: originY - cy + (index - (count - 1) / 2) * stackGap,
      };
    });
  }

  function finishOpen(seq) {
    if (seq !== machine.seq || machine.phase !== 'opening') return;
    machine.phase = 'open';
    machine.timeline = null;
    if (header) header.inert = true;
    clearOpenProps();
    const target = firstVisibleCard();
    if (target) target.focus({ preventScroll: true });
  }

  function open() {
    if (machine.phase === 'open' || machine.phase === 'opening') return;
    cancelTimeline();
    const seq = machine.seq;
    if (!machine.lastFocus || machine.phase === 'closed') {
      const active = document.activeElement;
      machine.lastFocus =
        active instanceof HTMLElement && active !== document.body && active.matches?.(FOCUSABLE) ? active : button;
    }
    const target = firstVisibleCard();
    if (target) applyTheme(target.dataset.tapeTheme);
    machine.phase = 'opening';
    menu.hidden = false;
    menu.inert = false;
    menu.setAttribute('aria-hidden', 'false');
    button.setAttribute('aria-expanded', 'true');
    if (label) label.textContent = 'Close';
    document.body.classList.add('menu-open');
    setBackgroundInert(true);
    onOpen?.();

    const list = visibleCards();

    if (prefersReducedMotion()) {
      gsap.set(menu, { autoAlpha: 1 });
      clearOpenProps();
      finishOpen(seq);
      return;
    }

    const origins = stackOrigins(list);
    list.forEach((card, index) => {
      const origin = origins[index];
      gsap.set(card, {
        x: origin.x,
        y: origin.y,
        scale: 0.28,
        rotation: index % 2 === 0 ? 90 : -90,
        opacity: 0,
        zIndex: index + 1,
      });
    });
    if (player) gsap.set(player, { y: 45, opacity: 0 });
    decos.forEach((node) => gsap.set(node, { scale: 0.6, opacity: 0, rotation: -10 }));

    machine.timeline = gsap.timeline({
      defaults: { ease: 'power3.out' },
      onComplete: () => finishOpen(seq),
    });
    machine.timeline
      .fromTo(menu, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.14 })
      .to(player, { y: 0, opacity: 1, duration: 0.32 }, 0.02)
      .to(decos, { scale: 1, opacity: 1, rotation: 0, duration: 0.42, stagger: 0.03 }, 0.18);
    // The stacked tapes appear inside the player, then fan out to their slots.
    if (list.length) {
      machine.timeline.to(list, { opacity: 1, duration: 0.12, stagger: 0.045 }, 0.2);
      machine.timeline.to(
        list,
        {
          x: 0,
          y: 0,
          scale: 1,
          rotation: 0,
          duration: 0.62,
          ease: 'back.out(1.35)',
          stagger: 0.075,
        },
        0.42,
      );
    }
  }

  function finishClose(seq) {
    if (seq !== machine.seq || machine.phase !== 'closing') return;
    machine.phase = 'closed';
    machine.timeline = null;
    menu.hidden = true;
    cards.forEach((card) => {
      card.classList.remove('is-current');
      gsap.set(card, { clearProps: 'all' });
    });
    decos.forEach((node) => gsap.set(node, { clearProps: 'all' }));
    if (player) gsap.set(player, { clearProps: 'all' });
    gsap.set(menu, { clearProps: 'all' });
    const pending = machine.pendingNav;
    machine.pendingNav = null;
    if (pending && typeof onNavigate === 'function') onNavigate(pending);
  }

  /* Shared teardown for close and pick: release the page, restore focus. */
  function beginClosing(navigate) {
    cancelTimeline();
    const seq = machine.seq;
    machine.phase = 'closing';
    machine.pendingNav = navigate;
    // Release the background before returning focus to it.
    if (header) header.inert = false;
    const opener = usableOpener();
    setBackgroundInert(false);
    button.setAttribute('aria-expanded', 'false');
    if (label) label.textContent = 'Menu';
    document.body.classList.remove('menu-open');
    menu.setAttribute('aria-hidden', 'true');
    menu.inert = true;
    onClose?.();
    try {
      opener.focus({ preventScroll: true });
    } catch {
      /* noop */
    }
    return seq;
  }

  function close({ navigate = null } = {}) {
    if (machine.phase === 'closed' || machine.phase === 'closing') return;
    const seq = beginClosing(navigate);

    if (prefersReducedMotion()) {
      gsap.set(menu, { autoAlpha: 0 });
      finishClose(seq);
      return;
    }
    machine.timeline = gsap.to(menu, {
      autoAlpha: 0,
      duration: 0.26,
      ease: 'power2.in',
      onComplete: () => finishClose(seq),
    });
  }

  /* Picking a tape: lift the chosen tape, fade the others out, then close. */
  function pick(card) {
    if (!card || machine.phase === 'closed' || machine.phase === 'closing') return;
    applyTheme(card.dataset.tapeTheme);
    cards.forEach((other) => other.classList.toggle('is-current', other === card));
    const seq = beginClosing(card.dataset.goto || null);

    if (prefersReducedMotion()) {
      gsap.set(menu, { autoAlpha: 0 });
      finishClose(seq);
      return;
    }
    const others = visibleCards().filter((node) => node !== card);
    machine.timeline = gsap.timeline({
      defaults: { ease: 'power2.in' },
      onComplete: () => finishClose(seq),
    });
    machine.timeline.to(card, { scale: 1.07, duration: 0.18, ease: 'power2.out' }, 0);
    if (others.length) {
      machine.timeline.to(others, { opacity: 0, scale: 0.9, y: 18, duration: 0.2, stagger: 0.035 }, 0.02);
    }
    machine.timeline.to(menu, { autoAlpha: 0, duration: 0.22 }, '>-0.02');
  }

  function toggle() {
    if (machine.phase === 'open' || machine.phase === 'opening') close();
    else open();
  }

  /* ---- events ---- */
  button.addEventListener('click', toggle, { signal });
  if (closeButton) closeButton.addEventListener('click', () => close(), { signal });
  if (shop) {
    shop.addEventListener(
      'click',
      (event) => {
        event.preventDefault();
        close({ navigate: shop.getAttribute('href') || '#collection' });
      },
      { signal },
    );
  }
  if (logo) {
    logo.addEventListener(
      'click',
      (event) => {
        event.preventDefault();
        close({ navigate: '#top' });
      },
      { signal },
    );
  }

  cards.forEach((card) => {
    const preview = () => applyTheme(card.dataset.tapeTheme);
    card.addEventListener('pointerenter', preview, { signal });
    card.addEventListener('focus', preview, { signal });
    card.addEventListener('click', () => pick(card), { signal });
  });

  document.addEventListener(
    'keydown',
    (event) => {
      if (machine.phase !== 'open' && machine.phase !== 'opening') return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = focusableIn(menu);
      if (!focusables.length) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const current = document.activeElement;
      if (event.shiftKey) {
        if (current === first || !menu.contains(current)) {
          event.preventDefault();
          last.focus();
        }
      } else if (current === last || !menu.contains(current)) {
        event.preventDefault();
        first.focus();
      }
    },
    { signal },
  );

  // If the visitor enables reduced motion mid-transition, settle immediately.
  const unsubscribeMotion = onMotionChange((reduced) => {
    if (!reduced) return;
    if (machine.phase === 'opening') {
      cancelTimeline();
      gsap.set(menu, { autoAlpha: 1 });
      clearOpenProps();
      finishOpen(machine.seq);
    } else if (machine.phase === 'closing') {
      cancelTimeline();
      gsap.set(menu, { autoAlpha: 0 });
      finishClose(machine.seq);
    }
  });

  gsap.set(menu, { autoAlpha: 0 });

  return {
    open,
    close,
    toggle,
    getPhase: () => machine.phase,
    getTheme: () => machine.theme,
    destroy() {
      cancelTimeline();
      controller.abort();
      unsubscribeMotion();
      setBackgroundInert(false);
      if (header) header.inert = false;
      document.body.classList.remove('menu-open');
      menu.hidden = true;
      menu.inert = true;
      gsap.set(menu, { clearProps: 'all' });
      machine.phase = 'closed';
    },
  };
}
