/* SIDE B CLUB - skater motion controller (src/features/rider.js).
   The original skater is a single hand-inked figure (no separate limb
   groups), so this drives whole-figure transforms instead of a bone rig:
     - poses: idle, rolling, push, lean, trick, static (each a transform recipe)
     - input: section progress (left/right travel lives in features/choreography.js)
     - motion: one continuous, gently eased rolling wave/bob so the figure keeps
       a subtle living motion and never jerks or restarts after a pause
     - lifecycle: one shared ticker, detached while offscreen/hidden, and a
       destroy() that kills tweens, observers, ScrollTrigger and listeners
     - reduced motion is checked BEFORE registering any animation; the live
       media-query listener tears everything down or starts it again. */

import { gsap, ScrollTrigger, addTick } from '../lib/gsap.js';
import { prefersReducedMotion, onMotionChange } from '../lib/motion.js';

const SKATER_POSES = ['idle', 'rolling', 'push', 'lean', 'trick', 'static'];

/* Whole-figure transform for each pose. `static` is the untouched illustration. */
const POSE_TARGETS = {
  static: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, skewX: 0 },
  idle: { x: 0, y: 0, rotation: 1.2, scaleX: 1, scaleY: 1, skewX: 0.4 },
  rolling: { x: 0, y: -5, rotation: -3.4, scaleX: 1.012, scaleY: 1.012, skewX: 1.4 },
  push: { x: 4, y: -12, rotation: 4.2, scaleX: 1.02, scaleY: 0.99, skewX: -2.2 },
  lean: { x: 8, y: -8, rotation: 7.5, scaleX: 1.022, scaleY: 1.012, skewX: -3.4 },
  trick: { x: -5, y: -22, rotation: -9, scaleX: 1.03, scaleY: 1.02, skewX: 2.6 },
};

const TRANSFORM_KEYS = ['x', 'y', 'rotation', 'scaleX', 'scaleY', 'skewX'];
const ORIGIN = '50% 62%';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const num = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
const zeroTransform = () => ({ x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, skewX: 0 });

const registry = new WeakMap();

export function animateSkater(container, options = {}) {
  if (!container || typeof container.querySelector !== 'function') return null;
  const svg = container.matches?.('svg') ? container : container.querySelector('svg');
  if (!svg) return null;
  if (registry.has(svg)) return registry.get(svg);

  const state = {
    destroyed: false,
    active: false,
    visible: true,
    inView: true,
    progress: 0,
    time: 0,
    manualPose: null,
    pose: 'static',
    transform: zeroTransform(),
    applied: { x: NaN, y: NaN, rotation: NaN, scaleX: NaN, scaleY: NaN, skewX: NaN },
  };

  let removeTick = null;
  let stopObserver = null;
  let scrollTrigger = null;
  let unsubscribeMotion = null;

  function applyTransform() {
    const next = {};
    let changed = false;
    TRANSFORM_KEYS.forEach((key) => {
      const value = Number(state.transform[key]) || 0;
      if (Math.abs(value - state.applied[key]) < 0.01) return;
      state.applied[key] = value;
      next[key] = value;
      changed = true;
    });
    if (changed) gsap.set(svg, { ...next, overwrite: 'auto' });
  }

  function prepare() {
    gsap.set(svg, { transformOrigin: ORIGIN, overwrite: 'auto' });
  }

  function resetTransforms() {
    gsap.killTweensOf(svg);
    gsap.set(svg, { clearProps: 'transform,transformOrigin' });
    state.transform = zeroTransform();
    TRANSFORM_KEYS.forEach((key) => {
      state.applied[key] = NaN;
    });
  }

  function pickPose() {
    if (state.manualPose) return state.manualPose;
    return 'rolling';
  }

  function update(dt, time, force = false) {
    if (state.destroyed) return;
    if (!force && (!state.active || !state.inView)) return;

    const safeDt = clamp(num(dt, 0.016), 0, 0.05);
    state.time += safeDt;

    const pose = pickPose();
    state.pose = pose;
    const base = POSE_TARGETS[pose] || POSE_TARGETS.static;
    const still = pose === 'static';
    const wave = Math.sin(state.time * 2.4);
    const bob = Math.sin(state.time * 1.7);
    const target = zeroTransform();

    TRANSFORM_KEYS.forEach((key) => {
      target[key] = base[key] ?? zeroTransform()[key];
    });

    if (!still) {
      target.rotation += wave * 0.9;
      target.y += bob * 3.5;
      target.skewX += wave * 0.7;
    }

    /* Smooth follow of the gently drifting target (time-constant ~250 ms) so
       pose changes fade in rather than snapping. */
    const ease = force ? 1 : 1 - Math.exp(-safeDt * 4);
    TRANSFORM_KEYS.forEach((key) => {
      state.transform[key] += (target[key] - state.transform[key]) * ease;
    });

    applyTransform();
    svg.dataset.pose = pose;
  }

  function tick(dt, time) {
    update(dt, time / 1000 || state.time);
  }

  function attachTick() {
    if (removeTick || state.destroyed) return;
    removeTick = addTick(tick);
  }

  function detachTick() {
    if (!removeTick) return;
    removeTick();
    removeTick = null;
  }

  function startObserver() {
    if (stopObserver || typeof IntersectionObserver !== 'function') return;
    const target = options.trigger || container.closest?.('section') || container;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        state.inView = entry.isIntersecting;
        if (state.inView) attachTick();
        else detachTick();
      },
      { rootMargin: '80px 0px', threshold: 0.01 },
    );
    observer.observe(target);
    stopObserver = () => observer.disconnect();
  }

  function startMotion() {
    if (state.active || state.destroyed || prefersReducedMotion()) {
      resetTransforms();
      svg.dataset.pose = 'static';
      return;
    }
    state.active = true;
    state.inView = true;
    gsap.set(svg, { clearProps: 'transform' });
    prepare();
    startObserver();
    if (options.scroll) {
      const scroll = options.scroll;
      const trigger = scroll.trigger || container.closest?.('section') || container;
      scrollTrigger = ScrollTrigger.create({
        trigger,
        start: scroll.start || 'top bottom',
        end: scroll.end || 'bottom top',
        onUpdate(self) {
          state.progress = clamp(num(self.progress, 0), 0, 1);
        },
      });
    }
    attachTick();
    update(0.016, 0, true);
  }

  function stopMotion({ reset = true } = {}) {
    state.active = false;
    detachTick();
    if (stopObserver) {
      stopObserver();
      stopObserver = null;
    }
    if (scrollTrigger) {
      scrollTrigger.kill();
      scrollTrigger = null;
    }
    if (reset) {
      resetTransforms();
      svg.dataset.pose = 'static';
    }
  }

  function onPreferenceChange(reduced) {
    if (state.destroyed) return;
    if (reduced) stopMotion({ reset: true });
    else startMotion();
  }

  function setPose(name) {
    if (state.destroyed) return state.pose;
    if (name === 'auto' || name == null) {
      state.manualPose = null;
      if (state.active) update(0.016, state.time, true);
      return state.pose;
    }
    if (!SKATER_POSES.includes(name)) return state.pose;
    state.manualPose = name;
    if (name === 'static') {
      // hold a genuinely still figure, whatever the scroll state
      state.transform = zeroTransform();
      applyTransform();
    }
    update(0.016, state.time, true);
    return state.pose;
  }

  function destroy() {
    if (state.destroyed) return;
    state.destroyed = true;
    if (unsubscribeMotion) {
      unsubscribeMotion();
      unsubscribeMotion = null;
    }
    stopMotion({ reset: true });
    resetTransforms();
    delete svg.dataset.rigged;
    delete svg.dataset.pose;
    registry.delete(svg);
  }

  svg.dataset.rigged = '1';
  registry.set(svg, {
    svg,
    getPose: () => state.pose,
    setPose,
    getState: () => ({ ...state, transform: { ...state.transform } }),
    destroy,
  });

  unsubscribeMotion = onMotionChange(onPreferenceChange);

  // Check reduced motion BEFORE creating the ticker, observer or ScrollTrigger.
  if (prefersReducedMotion()) {
    svg.dataset.pose = 'static';
  } else {
    startMotion();
  }

  return registry.get(svg);
}
