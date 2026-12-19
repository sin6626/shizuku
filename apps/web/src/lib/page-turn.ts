import { soakOutline, soakPhases } from './soak';

/** Which way the visitor goes: into the private library, or back out to the public wall. */
export type TurnDirection = 'in' | 'out';

/** How long the old page may stay frozen while the new one gets its first frame ready. */
const READY_WAIT_MS = 900;

/** What the arriving page shows once it has something to show: the library (or the login page), or a wall. */
const READY_SELECTOR: Readonly<Record<TurnDirection, string>> = {
  in: '.sz-library, .sz-login',
  out: '.sz-page',
};

const SVG = 'http://www.w3.org/2000/svg';
/** The wet rim's class; styles/turn.css gives it a view-transition-name, so it is its own layer above both pages. */
const RIM_CLASS = 'sz-soak-rim';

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

/** The blue that rings the edge while it is still wet; it is put in the arriving page so it is captured as new. */
function wetRim(): { readonly svg: SVGSVGElement; readonly path: SVGPathElement } {
  const svg = document.createElementNS(SVG, 'svg');
  svg.classList.add(RIM_CLASS);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  svg.append(path);
  document.body.append(svg);
  return { svg, path };
}

/**
 * Soaks the arriving page out from (x, y) in step with the view transition's own clock: `sz-turn-soak`
 * (styles/turn.css) on the new page sets the length, this draws the edge into `--soak` and the rim each frame.
 */
function soak(root: HTMLElement, x: number, y: number, rim: { readonly path: SVGPathElement }) {
  const reach = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const phases = soakPhases();
  const clock = document
    .getAnimations()
    .find(
      (a) =>
        a instanceof CSSAnimation &&
        a.animationName === 'sz-turn-soak' &&
        a.effect instanceof KeyframeEffect &&
        a.effect.pseudoElement === '::view-transition-new(root)',
    );
  const length = Number(clock?.effect?.getComputedTiming().duration) || 1;
  let frame = 0;
  const draw = () => {
    const ms = Number(clock?.currentTime ?? length);
    const progress = Math.min(1, ms / length);
    const edge = soakOutline(x, y, reach, progress, phases, ms);
    root.style.setProperty('--soak', `path('${edge}')`);
    rim.path.setAttribute('d', edge);
    // The rim dries as the water spreads
    rim.path.style.opacity = (0.55 * (1 - progress ** 2)).toFixed(3);
    frame = progress < 1 ? requestAnimationFrame(draw) : 0;
  };
  draw();
  return () => cancelAnimationFrame(frame);
}

/**
 * Goes to another page with a view transition between the public wall and the private library. `origin` is the
 * control that was used: the arriving page soaks out from it like water into paper, its edge uneven and wet with
 * blue that dries as it spreads, until it covers the farthest corner. With reduced motion the two pages only
 * cross-fade; without view transitions it simply navigates. The router commits navigations inside a React
 * transition, so the arriving page is awaited rather than flushed.
 */
export function turnPage(go: () => void, direction: TurnDirection, origin: Element | null): void {
  const root = document.documentElement;
  // A turn or a theme rise already under way: just go, so the two never fight over the page
  if (
    typeof document.startViewTransition !== 'function' ||
    root.dataset.turn !== undefined ||
    root.dataset.themeTurn !== undefined
  ) {
    go();
    return;
  }
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const box = origin?.getBoundingClientRect();
  const x = box ? box.left + box.width / 2 : window.innerWidth;
  const y = box ? box.top + box.height / 2 : 0;
  root.dataset.turn = still ? 'fade' : direction;
  if (!still) {
    // Nothing of the arriving page shows until the first edge is drawn
    root.style.setProperty('--soak', `circle(0px at ${x}px ${y}px)`);
  }
  let rim: ReturnType<typeof wetRim> | null = null;
  let stop = () => {};
  const transition = document.startViewTransition(async () => {
    go();
    if (!still) {
      rim = wetRim();
    }
    await whenNewPageReady(direction);
  });
  void transition.ready.then(
    () => {
      if (rim !== null) {
        stop = soak(root, x, y, rim);
      }
    },
    () => {},
  );
  const tidy = () => {
    stop();
    rim?.svg.remove();
    root.style.removeProperty('--soak');
    delete root.dataset.turn;
  };
  // Tidied up as soon as the turn is over, either way; a failed update is the router's to report
  void transition.finished.then(tidy, tidy);
}
