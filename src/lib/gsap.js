/* SIDE B CLUB — single GSAP registration point and shared ticker
   (src/lib/gsap.js). Draggable is deliberately not imported. */

import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);
/* Mobile browsers fire resize when the URL bar collapses; ignore those
   height-only viewport changes so ScrollTrigger never re-measures mid-scroll
   (and use the CSS svh/vh fallbacks in the stylesheets for stable heights). */
ScrollTrigger.config({ ignoreMobileResize: true });

export { gsap, ScrollTrigger };

/* One controlled ticker for continuous per-frame tasks (the skater rig).
   It rides GSAP's ticker but skips every subscriber while the document is
   hidden and detaches itself when the last subscriber leaves. */
const tasks = new Set();
let attached = false;

function loop(time, delta) {
  if (typeof document !== 'undefined' && document.hidden) return;
  const dt = Math.min(Math.max(Number(delta) || 0, 0), 50) / 1000;
  if (!Number.isFinite(dt) || dt <= 0) return;
  for (const task of [...tasks]) {
    try {
      task(dt, time);
    } catch (error) {
      console.error(error);
    }
  }
}

export function addTick(task) {
  if (typeof task !== 'function') return () => {};
  tasks.add(task);
  if (!attached) {
    gsap.ticker.add(loop);
    attached = true;
  }
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    tasks.delete(task);
    if (!tasks.size && attached) {
      gsap.ticker.remove(loop);
      attached = false;
    }
  };
}
