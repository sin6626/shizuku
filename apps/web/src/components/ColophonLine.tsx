import { useEffect, useRef } from 'react';

import { useReducedMotionFlag } from '../lib/motion';
import { onWaterLevel } from '../lib/water-level';

// The line is 48px of a 200 × 56 drawing, so the bead has room above it and the ripple room on either side
const LINE_Y = 40.5;
const CX = 100;
const HALF = 24;
const FALL = 32;
const BEAD = 2.25;
const CONDENSE_MS = 240;
const HANG_MS = 160;
const FALL_MS = 300;
const SETTLE_MS = 1000;
const IMPACT_MS = CONDENSE_MS + HANG_MS + FALL_MS;
const REDUCED_MS = 700;
/** The top bar's water takes this long to reach the end of its line. */
const WAIT_FOR_WATER_MS = 280;

const SVG = 'http://www.w3.org/2000/svg';
const easeOut = (p: number) => 1 - (1 - p) ** 3;

/** The line bends as a quadratic whose middle sits `dip` px below rest. */
const curve = (dip: number) => `M${CX - HALF} ${LINE_Y} Q${CX} ${(LINE_Y + 2 * dip).toFixed(2)} ${CX + HALF} ${LINE_Y}`;

function draw<K extends 'ellipse' | 'line' | 'path'>(tag: K, attrs: Record<string, string | number>) {
  const el = document.createElementNS(SVG, tag);
  set(el, attrs);
  return el;
}

function set(el: SVGElement, attrs: Record<string, string | number>) {
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, typeof value === 'number' ? value.toFixed(2) : value);
  }
}

interface Fall {
  readonly start: number;
  readonly group: SVGGElement;
  readonly tint: SVGPathElement;
  /** Absent under reduced motion: then nothing falls and the line does not bend. */
  readonly motion: {
    readonly bead: SVGEllipseElement;
    readonly ring: SVGEllipseElement;
    readonly left: SVGLineElement;
    readonly right: SVGLineElement;
  } | null;
}

/** Moves one drop to `t` ms after it began; returns how far it presses the line down, or null once it has settled. */
function step(fall: Fall, t: number): number | null {
  const { tint, motion } = fall;
  if (motion === null) {
    if (t >= REDUCED_MS) {
      return null;
    }
    tint.style.opacity = (Math.sin((Math.PI * t) / REDUCED_MS) * 0.9).toFixed(3);
    return 0;
  }
  const { bead, ring, left, right } = motion;
  if (t < CONDENSE_MS) {
    const p = easeOut(t / CONDENSE_MS);
    set(bead, { rx: BEAD * p, ry: BEAD * p, cy: LINE_Y - FALL });
    bead.style.opacity = p.toFixed(3);
    return 0;
  }
  if (t < CONDENSE_MS + HANG_MS) {
    const p = (t - CONDENSE_MS) / HANG_MS;
    set(bead, { rx: BEAD, ry: BEAD * (1 + 0.08 * p), cy: LINE_Y - FALL + 0.6 * p });
    bead.style.opacity = '1';
    return 0;
  }
  if (t < IMPACT_MS) {
    // Gravity: the distance grows with the square of the time, and the bead draws out as it speeds up
    const q = ((t - CONDENSE_MS - HANG_MS) / FALL_MS) ** 2;
    set(bead, { rx: BEAD * (1 - 0.14 * q), ry: BEAD * (1.08 + 0.34 * q), cy: LINE_Y - FALL + 0.6 + (FALL - 3.2) * q });
    return 0;
  }
  const since = t - IMPACT_MS;
  if (since >= SETTLE_MS) {
    return null;
  }
  const merge = Math.min(1, since / 60);
  set(bead, { rx: BEAD * (1 + 0.6 * merge), ry: BEAD * 1.4 * (1 - merge), cy: LINE_Y - 1 });
  bead.style.opacity = (1 - merge).toFixed(3);
  // A short length of blue spreads from where it landed, past both ends of the line, and fades
  const fade = (1 - since / SETTLE_MS) ** 1.6;
  const reach = 3 + 61 * easeOut(Math.min(1, since / 720));
  const inner = Math.min(HALF, reach);
  tint.style.strokeDasharray = `0 ${(HALF - inner).toFixed(2)} ${(2 * inner).toFixed(2)} 200`;
  tint.style.opacity = (0.95 * fade).toFixed(3);
  const out = Math.max(0, reach - HALF);
  set(left, { x1: CX - HALF - out });
  set(right, { x2: CX + HALF + out });
  const edge = (0.55 * fade * (1 - out / 80)).toFixed(3);
  left.style.opacity = edge;
  right.style.opacity = edge;
  const ring1 = easeOut(Math.min(1, since / 900));
  set(ring, { rx: 3 + 42 * ring1, ry: 0.8 + 3.6 * ring1 });
  ring.style.opacity = (0.5 * (1 - ring1)).toFixed(3);
  // The line takes it like a surface: one soft give, one smaller rise, then level again
  return 3.2 * Math.exp(-since / 170) * Math.sin((2 * Math.PI * since) / 280);
}

function begin(svg: SVGSVGElement, reduced: boolean): Fall {
  const group = document.createElementNS(SVG, 'g');
  const tint = draw('path', { class: 'sz-colophon-tint', d: curve(0) });
  tint.style.opacity = '0';
  group.append(tint);
  let motion: Fall['motion'] = null;
  if (!reduced) {
    motion = {
      ring: draw('ellipse', { class: 'sz-colophon-ring', cx: CX, cy: LINE_Y, rx: 0, ry: 0 }),
      left: draw('line', { class: 'sz-colophon-tint', x1: CX - HALF, x2: CX - HALF, y1: LINE_Y, y2: LINE_Y }),
      right: draw('line', { class: 'sz-colophon-tint', x1: CX + HALF, x2: CX + HALF, y1: LINE_Y, y2: LINE_Y }),
      bead: draw('ellipse', { class: 'sz-colophon-bead', cx: CX, cy: LINE_Y - FALL, rx: 0, ry: 0 }),
    };
    for (const el of [motion.ring, motion.left, motion.right]) {
      el.style.opacity = '0';
    }
    group.append(motion.ring, motion.left, motion.right, motion.bead);
  }
  svg.append(group);
  return { start: performance.now(), group, tint, motion };
}

/**
 * The short hairline over 汇成一墙. When the wall has been walked to its end with everything in, so the top bar's water
 * is full, one drop gathers above the line, falls into it and spreads away; then the line is still again. Once a visit.
 * Under reduced motion nothing falls or bends: the line takes the blue once and gives it back.
 */
export function ColophonLine() {
  const hostRef = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotionFlag();
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;

  useEffect(() => {
    const host = hostRef.current!;
    const svg = host.querySelector('svg')!;
    const rest = svg.querySelector('path')!;
    let fall: Fall | null = null;
    let frame = 0;
    let wait = 0;

    const tick = (now: number) => {
      const press = step(fall!, now - fall!.start);
      if (press === null) {
        fall!.group.remove();
        rest.setAttribute('d', curve(0));
        host.dataset.state = 'still';
        return;
      }
      const d = curve(press);
      rest.setAttribute('d', d);
      fall!.tint.setAttribute('d', d);
      frame = requestAnimationFrame(tick);
    };

    const stop = onWaterLevel((level) => {
      if (fall !== null || wait !== 0 || level < 0.999) {
        return;
      }
      const box = host.getBoundingClientRect();
      if (box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth) {
        return;
      }
      wait = window.setTimeout(() => {
        fall = begin(svg, reducedRef.current);
        host.dataset.state = 'moving';
        host.dataset.drops = '1';
        frame = requestAnimationFrame(tick);
      }, WAIT_FOR_WATER_MS);
    });

    return () => {
      stop();
      clearTimeout(wait);
      cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <span ref={hostRef} className="sz-colophon-line" data-testid="colophon-line" data-state="still" data-drops="0" aria-hidden="true">
      <svg viewBox="0 0 200 56">
        <path className="sz-colophon-rest" d={curve(0)} />
      </svg>
    </span>
  );
}
