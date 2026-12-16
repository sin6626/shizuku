import { useEffect, useRef } from 'react';

import { useReducedMotionFlag } from '../lib/motion';

const LINES = ['一滴一点攒下来的图', '最后汇成一墙'] as const;
/** How long each line stays before the other one rises in its place. */
const HOLD_MS = 3500;
const EASE_IN_PLACE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const EASE_AWAY = 'cubic-bezier(0.4, 0, 1, 1)';

type Chars = readonly HTMLElement[];

function rise(chars: Chars, reduced: boolean): Promise<unknown> {
  return Promise.all(
    chars.map(
      (char, i) =>
        char.animate(
          reduced
            ? [{ opacity: 0 }, { opacity: 1 }]
            : [
                { opacity: 0, transform: 'translateY(0.6em)', filter: 'blur(3px)' },
                { opacity: 1, transform: 'none', filter: 'blur(0)' },
              ],
          { duration: reduced ? 150 : 560, delay: reduced ? 0 : i * 55, easing: EASE_IN_PLACE, fill: 'both' },
        ).finished,
    ),
  );
}

function leave(chars: Chars, reduced: boolean): Promise<unknown> {
  return Promise.all(
    chars.map(
      (char, i) =>
        char.animate(
          reduced
            ? [{ opacity: 1 }, { opacity: 0 }]
            : [
                { opacity: 1, transform: 'none', filter: 'blur(0)' },
                { opacity: 0, transform: 'translateY(-0.45em)', filter: 'blur(2px)' },
              ],
          { duration: reduced ? 150 : 320, delay: reduced ? 0 : i * 22, easing: EASE_AWAY, fill: 'both' },
        ).finished,
    ),
  );
}

/**
 * The two halves of the project's saying take turns in one place: the line on show drifts up and away, and the
 * other rises character by character out of a little mist. Both lines share one grid cell, so the place is as wide
 * as the longer line and nothing beside it moves. With reduced motion the lines only cross-fade. The mist is a
 * filter on each character, the one exception to animating only transform and opacity, chosen on the design board.
 */
export function Saying() {
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotionFlag();

  useEffect(() => {
    const lines = [...ref.current!.querySelectorAll<HTMLElement>('[data-line]')].map(
      (line) => [...line.children] as HTMLElement[],
    );
    let shown = 0;
    let timer = 0;
    let alive = true;
    const root = ref.current!;
    const turn = async () => {
      // Hidden (a phone hides the saying, or the tab is in the background): wait without animating anything
      if (document.hidden || root.getClientRects().length === 0) {
        timer = window.setTimeout(turn, HOLD_MS);
        return;
      }
      const next = (shown + 1) % lines.length;
      await leave(lines[shown]!, reduced);
      if (!alive) return;
      await rise(lines[next]!, reduced);
      if (!alive) return;
      shown = next;
      timer = window.setTimeout(turn, HOLD_MS);
    };
    timer = window.setTimeout(turn, HOLD_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      lines.flat().forEach((char) => char.getAnimations().forEach((animation) => animation.cancel()));
    };
  }, [reduced]);

  return (
    <span ref={ref} className="sz-saying" data-testid="public-saying">
      <span className="sr-only">{LINES.join('，')}</span>
      {LINES.map((line, i) => (
        <span key={line} data-line={i} aria-hidden="true">
          {[...line].map((char, k) => (
            <span key={k}>{char}</span>
          ))}
        </span>
      ))}
    </span>
  );
}
