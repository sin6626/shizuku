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

export const LIGHTBOX_DISMISS_MIN_SCALE = 0.82;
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
