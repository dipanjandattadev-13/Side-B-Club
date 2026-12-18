/* SIDE B CLUB — live reduced-motion preference (src/lib/motion.js).
   Checks the media query before any animation module registers work and
   notifies subscribers when the visitor changes the preference at runtime. */

const subscribers = new Set();
let current = false;
let mediaQuery = null;
let initialised = false;

function applyPreference(next) {
  const changed = next !== current;
  current = next;
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.classList.toggle('is-reduced-motion', current);
  }
  if (changed) {
    [...subscribers].forEach((fn) => {
      try {
        fn(current);
      } catch (error) {
        console.error(error);
      }
    });
  }
}

function onChange(event) {
  applyPreference(event.matches);
}

export function initMotionPreference() {
  if (initialised || typeof window === 'undefined' || !window.matchMedia) return current;
  initialised = true;
  mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  current = mediaQuery.matches;
  applyPreference(current);
  if (typeof mediaQuery.addEventListener === 'function') {
    mediaQuery.addEventListener('change', onChange);
  } else if (typeof mediaQuery.addListener === 'function') {
    mediaQuery.addListener(onChange);
  }
  return current;
}

export function prefersReducedMotion() {
  if (!initialised) initMotionPreference();
  return current;
}

/** Subscribe to live preference changes. Returns an unsubscribe function. */
export function onMotionChange(callback) {
  if (!initialised) initMotionPreference();
  subscribers.add(callback);
  return () => subscribers.delete(callback);
}
