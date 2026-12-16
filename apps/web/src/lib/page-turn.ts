/** Which way the visitor goes: into the private library, or back out to the public wall. */
export type TurnDirection = 'in' | 'out';

/** How long the old page may stay frozen while the new one gets its first frame ready. */
const READY_WAIT_MS = 900;

/** What the arriving page shows once it has something to show: the library (or the login page), or a wall. */
const READY_SELECTOR: Readonly<Record<TurnDirection, string>> = {
  in: '.sz-library, .sz-login',
  out: '.sz-page',
};

/** Frames are held while a view transition updates the page, so waiting is done on timers, never on frames. */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function whenNewPageReady(direction: TurnDirection): Promise<void> {
  const until = performance.now() + READY_WAIT_MS;
  await pause(16);
  while (document.querySelector(READY_SELECTOR[direction]) === null && performance.now() < until) {
    await pause(16);
  }
}

/**
 * Goes to another page with a view transition between the public wall and the private library. `origin` is the
 * control that was used: going in, the library spreads out of it; going out, the library gathers back into it. The
 * circle reaches exactly the farthest corner, so it is moving on screen the whole time. With reduced motion the two
 * pages only cross-fade; without view transitions it simply navigates. The router commits navigations inside a React
 * transition, so the arriving page is awaited rather than flushed.
 */
export function turnPage(go: () => void, direction: TurnDirection, origin: Element | null): void {
  const root = document.documentElement;
  // A turn already under way: just go, so the two never fight over the page
  if (typeof document.startViewTransition !== 'function' || root.dataset.turn !== undefined) {
    go();
    return;
  }
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    root.dataset.turn = 'fade';
  } else {
    const box = origin?.getBoundingClientRect();
    const x = box ? box.left + box.width / 2 : window.innerWidth;
    const y = box ? box.top + box.height / 2 : 0;
    root.style.setProperty('--turn-x', `${x}px`);
    root.style.setProperty('--turn-y', `${y}px`);
    root.style.setProperty(
      '--turn-r',
      `${Math.ceil(Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y)))}px`,
    );
    root.dataset.turn = direction;
  }
  const transition = document.startViewTransition(async () => {
    go();
    await whenNewPageReady(direction);
  });
  void transition.finished.finally(() => {
    delete root.dataset.turn;
  });
}
