/* SIDE B CLUB — hero media wiring and video lifecycle (src/features/hero-video.js).
   - applyHeroMedia(): sets the two <source> srcs and the poster from the
     media manifest (desktop >= 1024 px / mobile), so an admin-managed hero
     upload goes live without touching markup. The <source> elements are never
     removed, so the browser downloads only the matching desktop or mobile file.
   - initHeroVideo(): plays only while the hero is intersecting, the tab is
     visible and motion is allowed; reduced motion shows the poster only and
     sets preload="none". */

import { qsa } from '../lib/dom.js';
import { prefersReducedMotion, onMotionChange } from '../lib/motion.js';

const DESKTOP_QUERY = '(min-width: 1024px)';

/**
 * Point the hero video's sources and poster at manifest entries.
 * @param {HTMLVideoElement | null} video
 * @param {ReturnType<import('../lib/media.js').createMediaLookup>} media
 */
export function applyHeroMedia(video, media) {
  if (!video || !media) return () => {};
  const sources = qsa('source', video);
  let changed = false;
  const pairs = [
    [sources[0], media.get('hero.video.desktop')],
    [sources[1], media.get('hero.video.mobile')],
  ];
  pairs.forEach(([source, entry]) => {
    if (source && entry && entry.src && source.getAttribute('src') !== entry.src) {
      source.setAttribute('src', entry.src);
      changed = true;
    }
  });
  if (changed) video.load();

  const desktopQuery = window.matchMedia(DESKTOP_QUERY);
  const desktopPoster = media.get('hero.poster.desktop');
  const mobilePoster = media.get('hero.poster.mobile');
  const applyPoster = () => {
    const entry = desktopQuery.matches ? desktopPoster : mobilePoster || desktopPoster;
    if (entry && entry.src && video.getAttribute('poster') !== entry.src) {
      video.setAttribute('poster', entry.src);
    }
  };
  applyPoster();
  desktopQuery.addEventListener?.('change', applyPoster);
  return () => desktopQuery.removeEventListener?.('change', applyPoster);
}

export function initHeroVideo(video) {
  if (!video) return { destroy() {} };
  const section = video.closest('.hero') || video;
  let intersecting = false;
  let destroyed = false;

  function sync() {
    if (destroyed) return;
    const reduced = prefersReducedMotion();
    if (reduced) {
      /* Reduced motion: show only the poster (first frame), never load data. */
      if (!video.paused) video.pause();
      if (video.getAttribute('preload') !== 'none') video.preload = 'none';
      return;
    }
    if (video.getAttribute('preload') === 'none') video.preload = 'metadata';
    const shouldPlay = intersecting && !document.hidden;
    if (shouldPlay) {
      if (video.paused) {
        const attempt = video.play();
        if (attempt && typeof attempt.catch === 'function') {
          attempt.catch(() => {
            /* autoplay policy */
          });
        }
      }
    } else if (!video.paused) {
      video.pause();
    }
  }

  let observer = null;
  if (typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        intersecting = Boolean(entry?.isIntersecting);
        sync();
      },
      { threshold: 0.08 },
    );
    observer.observe(section);
  } else {
    intersecting = true;
  }

  const onVisibility = () => sync();
  document.addEventListener('visibilitychange', onVisibility);
  const unsubscribeMotion = onMotionChange(sync);
  sync();

  return {
    sync,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      unsubscribeMotion();
      video.pause();
    },
  };
}
