/** How the hall is being walked, as its floor feels it. */
export interface Stir {
  /** Where the hall stood, in CSS px, and when (ms, a frame's time). */
  readonly scroll: number;
  readonly at: number;
  /** Its smoothed speed in px per ms, signed. */
  readonly v: number;
  /** How stirred the water is, 0 (still) to 1. */
  readonly stir: number;
}

/** The speed, in px per ms, at which the water is stirred to 1 − 1/e: a light swipe is about half, a flick nearly all. */
const WAKE_SPEED = 1.1;
/** The water wakes quickly (ms), and settles again over about a second once the hall stops. */
const RISE_MS = 90;
const FALL_MS = 500;
/** One jittery frame must not throw the water, so the speed is smoothed over this long (ms). */
const SPEED_MS = 50;

export const stillStir = (scroll: number): Stir => ({ scroll, at: 0, v: 0, stir: 0 });

/**
 * The next frame's stir, from where the hall stands now. Whatever moved it (the walk's spring, a hand dragging, the
 * browser's own wheel or touch scrolling) the floor feels the same speed: the water wants 1 − e^(−|v| / 1.1) and moves
 * towards it with a time constant of 90 ms when that is more and 500 ms when it is less. Below 0.002 it is still.
 */
export function stirAfter(previous: Stir, scroll: number, now: number): Stir {
  const dt = previous.at === 0 ? 16 : Math.min(64, Math.max(1, now - previous.at));
  const raw = (scroll - previous.scroll) / dt;
  const v = previous.v + (raw - previous.v) * (1 - Math.exp(-dt / SPEED_MS));
  const want = 1 - Math.exp(-Math.abs(v) / WAKE_SPEED);
  const tau = want > previous.stir ? RISE_MS : FALL_MS;
  const stir = previous.stir + (want - previous.stir) * (1 - Math.exp(-dt / tau));
  return { scroll, at: now, v, stir: stir < 0.002 && want < 0.002 ? 0 : stir };
}
