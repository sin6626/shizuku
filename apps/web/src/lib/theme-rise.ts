import { soakEase } from './soak';

/** Each wave: how far it lifts the surface (px), its length (px per radian), and how fast it drifts (radians per ms). */
const WAVES = [
  { amplitude: 9, length: 140, drift: 1 / 91 },
  { amplitude: 5, length: 61, drift: -1 / 63 },
  { amplitude: 3, length: 290, drift: 1 / 200 },
] as const;
const AMPLITUDE_SUM = WAVES.reduce((sum, wave) => sum + wave.amplitude, 0);
/** How far above the top the surface ends, so the last of the wave has left the page. */
const OVERSHOOT = 40;
const STEP = 24;

/** One random starting phase per wave, so no two risings have the same surface. */
export function risePhases(random: () => number = Math.random): readonly number[] {
  return WAVES.map(() => random() * 2 * Math.PI);
}

/**
 * The water's surface at `progress` (0-1): the level eases from just below the foot of the page to above its top,
 * and the waves on it drift with `ms` and die away as it settles, so at 0 nothing is above `height` and at 1
 * nothing is below 0.
 */
function surface(
  progress: number,
  width: number,
  height: number,
  ms: number,
  phases: readonly number[],
): [number, number][] {
  const done = Math.min(1, Math.max(0, progress));
  const level = height + AMPLITUDE_SUM - soakEase(done) * (height + AMPLITUDE_SUM + OVERSHOOT);
  const points: [number, number][] = [];
  for (let x = 0; ; x = Math.min(width, x + STEP)) {
    let wave = 0;
    for (const [w, { amplitude, length, drift }] of WAVES.entries()) {
      wave += amplitude * Math.sin(x / length + (phases[w] ?? 0) + ms * drift);
    }
    points.push([x, level + (1 - done) * wave]);
    if (x >= width) {
      return points;
    }
  }
}

/** The CSS `polygon(...)` of what the new theme covers: everything below the surface, closed along the bottom. */
export function riseOutline(
  progress: number,
  width: number,
  height: number,
  ms: number,
  phases: readonly number[] = [],
): string {
  const edge = surface(progress, width, height, ms, phases).map(([x, y]) => `${x}px ${y.toFixed(1)}px`);
  return `polygon(${edge.join(',')},${width}px ${height}px,0px ${height}px)`;
}

/** The same surface as an SVG path, for the thin line that rides on it. */
export function riseLine(
  progress: number,
  width: number,
  height: number,
  ms: number,
  phases: readonly number[] = [],
): string {
  return `M${surface(progress, width, height, ms, phases)
    .map(([x, y]) => `${x} ${y.toFixed(1)}`)
    .join('L')}`;
}

const SVG = 'http://www.w3.org/2000/svg';
/** The line's class; styles/turn.css gives it a view-transition-name, so it is its own layer above both themes. */
const LINE_CLASS = 'sz-rise-line';

function surfaceLine(): { readonly svg: SVGSVGElement; readonly path: SVGPathElement } {
  const svg = document.createElementNS(SVG, 'svg');
  svg.classList.add(LINE_CLASS);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  svg.append(path);
  document.body.append(svg);
  return { svg, path };
}

/**
 * Draws the rise in step with the view transition's own clock: `sz-theme-rise` (styles/turn.css) on the new
 * theme sets the length, this writes the covered region into `--rise` and the line each frame.
 */
function draw(root: HTMLElement, line: { readonly path: SVGPathElement }): () => void {
  const clock = document
    .getAnimations()
    .find(
      (a) =>
        a instanceof CSSAnimation &&
        a.animationName === 'sz-theme-rise' &&
        a.effect instanceof KeyframeEffect &&
        a.effect.pseudoElement === '::view-transition-new(root)',
    );
  const length = Number(clock?.effect?.getComputedTiming().duration) || 1;
  const phases = risePhases();
  let frame = 0;
  const step = () => {
    const ms = Number(clock?.currentTime ?? length);
    const progress = Math.min(1, ms / length);
    const { innerWidth: w, innerHeight: h } = window;
    root.style.setProperty('--rise', riseOutline(progress, w, h, ms, phases));
    line.path.setAttribute('d', riseLine(progress, w, h, ms, phases));
    // The line fades as the water settles
    line.path.style.opacity = (0.9 * (1 - progress ** 2)).toFixed(3);
    frame = progress < 1 ? requestAnimationFrame(step) : 0;
  };
  step();
  return () => cancelAnimationFrame(frame);
}

/**
 * Runs `change` (which flips the theme) as a rising of the new theme from the foot of the page, in a view
 * transition: the old theme stays put and the new one fills in below a wavering surface that carries a thin blue
 * line. `change` is given the transition's end, so it can hold the page's own transitions off until then. Without
 * view transitions, while a page turn or another rise runs, or with reduced motion (nothing moves, the theme just
 * flips), the change is made at once.
 */
export function riseTheme(change: (settled?: Promise<unknown>) => void): void {
  const root = document.documentElement;
  if (
    typeof document.startViewTransition !== 'function' ||
    root.dataset.turn !== undefined ||
    root.dataset.themeTurn !== undefined ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    change();
    return;
  }
  root.dataset.themeTurn = '';
  // Nothing of the new theme shows until the first surface is drawn
  root.style.setProperty('--rise', riseOutline(0, window.innerWidth, window.innerHeight, 0));
  let line: ReturnType<typeof surfaceLine> | null = null;
  let stop = () => {};
  const transition = document.startViewTransition(() => {
    change(transition.finished.catch(() => {}));
    line = surfaceLine();
  });
  void transition.ready.then(
    () => {
      if (line !== null) {
        stop = draw(root, line);
      }
    },
    () => {},
  );
  const tidy = () => {
    stop();
    line?.svg.remove();
    root.style.removeProperty('--rise');
    delete root.dataset.themeTurn;
  };
  void transition.finished.then(tidy, tidy);
}
