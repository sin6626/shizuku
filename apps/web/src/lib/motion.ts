import type { Transition } from 'motion/react';
import { useReducedMotion } from 'motion/react';

/**
 * Continuity motion primitives strictly derived from docs/animation-spec.md.
 * Desktop web targets ~2/3 of mobile durations; breakpoint resizes stay static.
 */
export const MOTION_CURVE = [0.32, 0.72, 0, 1] as const;
export const MOTION_CURVE_CSS = 'cubic-bezier(0.32, 0.72, 0, 1)';

export const MOTION_DURATIONS = {
  mobile: {
    lightboxMs: 540,
    panelMs: 400,
    pillMs: 420,
  },
  desktop: {
    lightboxMs: 360,
    panelMs: 260,
    pillMs: 280,
  },
  menuStaggerMs: 25,
  reducedFadeMs: 150,
} as const;

export const PANEL_BACKDROP_CONTENT_SCALE = 0.94;

export function createPillTransition(reducedMotion: boolean): Transition {
  if (reducedMotion) {
    return {
      duration: MOTION_DURATIONS.reducedFadeMs / 1000,
      ease: 'linear',
    };
  }
  return {
    duration: MOTION_DURATIONS.desktop.pillMs / 1000,
    ease: MOTION_CURVE,
  };
}

export function createPanelTransition(reducedMotion: boolean): Transition {
  if (reducedMotion) {
    return {
      duration: MOTION_DURATIONS.reducedFadeMs / 1000,
      ease: 'linear',
    };
  }
  return {
    duration: MOTION_DURATIONS.desktop.panelMs / 1000,
    ease: MOTION_CURVE,
  };
}

export function createLightboxTransition(reducedMotion: boolean): Transition {
  if (reducedMotion) {
    return {
      duration: MOTION_DURATIONS.reducedFadeMs / 1000,
      ease: 'linear',
    };
  }
  return {
    duration: MOTION_DURATIONS.desktop.lightboxMs / 1000,
    ease: MOTION_CURVE,
  };
}

export function createStaggerItemTransition(index: number, reducedMotion: boolean): Transition {
  if (reducedMotion) {
    return {
      duration: MOTION_DURATIONS.reducedFadeMs / 1000,
      ease: 'linear',
    };
  }
  return {
    duration: MOTION_DURATIONS.desktop.panelMs / 1000,
    delay: (index * MOTION_DURATIONS.menuStaggerMs) / 1000,
    ease: MOTION_CURVE,
  };
}

export function useReducedMotionFlag(): boolean {
  return Boolean(useReducedMotion());
}

/**
 * Springs for the primitives in components/ui. Critically damped or just under, so a panel
 * settles with one soft breath instead of a wobble. Reduced motion falls back to the 150ms fade.
 */
export const SPRINGS = {
  /** Menus, popovers, tooltips: unfolds from its trigger. */
  pop: { type: 'spring', stiffness: 560, damping: 38, mass: 0.8 },
  /** Dialogs: rises a little and settles. */
  dialog: { type: 'spring', stiffness: 420, damping: 34, mass: 0.9 },
  /** Selection pills and highlights gliding between items. */
  pill: { type: 'spring', stiffness: 520, damping: 42, mass: 0.7 },
  /** The view switch's thumb flowing like a drop: softer, so it stretches on the way. */
  drop: { type: 'spring', stiffness: 300, damping: 24, mass: 0.9 },
} as const satisfies Record<string, Transition>;

export function springOrFade(spring: Transition, reducedMotion: boolean): Transition {
  return reducedMotion
    ? { duration: MOTION_DURATIONS.reducedFadeMs / 1000, ease: 'linear' }
    : spring;
}
