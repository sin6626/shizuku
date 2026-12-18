import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react';

import { useReducedMotionFlag } from '../lib/motion';

// The line sits 40.5 units down a 56-unit drawing, so a bead has room to gather above it; the drawing reaches PAD past
// both ends so the blue and the ripple can run off the line's ends
const LINE_Y = 40.5;
const PAD = 72;
const FALL = 32;
const BEAD = 2.25;
const CONDENSE_MS = 240;
const HANG_MS = 160;
const FALL_MS = 300;
const SETTLE_MS = 1000;
/** From the bead first gathering to it meeting the line. */
const IMPACT_MS = CONDENSE_MS + HANG_MS + FALL_MS;
/** Under reduced motion the line only takes the blue and gives it back, over this long. */
const TINT_MS = 700;

const SVG = 'http://www.w3.org/2000/svg';
const easeOut = (p: number) => 1 - (1 - p) ** 3;

function draw<K extends 'ellipse' | 'g' | 'line' | 'path'>(tag: K, attrs: Record<string, string | number> = {}) {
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
  /** Where it lands, in drawing units. */
  readonly cx: number;
  readonly group: SVGGElement;
  readonly tint: SVGPathElement;
  /** How far it presses the line down where it landed, this frame. */
  dip: number;
  /** Absent under reduced motion: then nothing falls and the line does not bend. */
  readonly motion: {
    readonly bead: SVGEllipseElement;
    readonly ring: SVGEllipseElement;
    readonly left: SVGLineElement;
    readonly right: SVGLineElement;
  } | null;
}

export interface DropLineHandle {
  /** One drop where `at` says along the line, 0 its left end and 1 its right. */
  drop(at: number): void;
}

/**
 * A hairline that takes drops. A bead gathers above the point asked for, hangs, falls into the line, bends it once like
 * a surface and spreads a length of blue either way that fades; then the line is level and still again. Drops can
 * overlap. Under reduced motion nothing falls or bends: the whole line takes the blue once and gives it back.
 * `data-state` says `moving` or `still`, `data-drops` how many have fallen.
 */
export function DropLine({
  ref,
  className = '',
  testId,
}: {
  readonly ref?: Ref<DropLineHandle>;
  readonly className?: string;
  readonly testId?: string;
}) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const engine = useRef<((at: number, reduced: boolean) => void) | null>(null);
  const reduced = useReducedMotionFlag();
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;

  useLayoutEffect(() => {
    const host = hostRef.current!;
    const svg = host.querySelector('svg')!;
    const rest = svg.querySelector('path')!;
    let width = 0;
    let falls: Fall[] = [];
    let frame = 0;
    let fallen = 0;

    const level = () => `M${PAD} ${LINE_Y} L${PAD + width} ${LINE_Y}`;
    // The line bends under each drop as a bell, as wide as a short line allows
    const bent = () => {
      const pressing = falls.filter((fall) => fall.dip !== 0);
      if (pressing.length === 0) {
        return level();
      }
      const spread = Math.min(16, width / 3);
      let d = `M${PAD} ${LINE_Y}`;
      for (let x = PAD; x < PAD + width; x += 3) {
        const y = pressing.reduce((sum, fall) => sum + fall.dip * Math.exp(-(((x - fall.cx) / spread) ** 2)), LINE_Y);
        d += ` L${x} ${y.toFixed(2)}`;
      }
      return `${d} L${PAD + width} ${LINE_Y}`;
    };

    const measure = () => {
      width = host.getBoundingClientRect().width;
      svg.setAttribute('viewBox', `0 0 ${width + 2 * PAD} 56`);
      svg.style.left = `${-PAD}px`;
      svg.style.width = `${width + 2 * PAD}px`;
      rest.setAttribute('d', bent());
    };

    /** Moves one drop to `t` ms after it began; false once it has settled. */
    const step = (fall: Fall, t: number): boolean => {
      const { tint, motion, cx } = fall;
      if (motion === null) {
        tint.style.opacity = (Math.sin((Math.PI * Math.min(t, TINT_MS)) / TINT_MS) * 0.9).toFixed(3);
        return t < TINT_MS;
      }
      const { bead, ring, left, right } = motion;
      if (t < CONDENSE_MS) {
        const p = easeOut(t / CONDENSE_MS);
        set(bead, { rx: BEAD * p, ry: BEAD * p, cy: LINE_Y - FALL });
        bead.style.opacity = p.toFixed(3);
        return true;
      }
      if (t < CONDENSE_MS + HANG_MS) {
        const p = (t - CONDENSE_MS) / HANG_MS;
        set(bead, { rx: BEAD, ry: BEAD * (1 + 0.08 * p), cy: LINE_Y - FALL + 0.6 * p });
        bead.style.opacity = '1';
        return true;
      }
      if (t < IMPACT_MS) {
        // Gravity: the distance grows with the square of the time, and the bead draws out as it speeds up
        const q = ((t - CONDENSE_MS - HANG_MS) / FALL_MS) ** 2;
        set(bead, { rx: BEAD * (1 - 0.14 * q), ry: BEAD * (1.08 + 0.34 * q), cy: LINE_Y - FALL + 0.6 + (FALL - 3.2) * q });
        return true;
      }
      const since = t - IMPACT_MS;
      if (since >= SETTLE_MS) {
        fall.dip = 0;
        return false;
      }
      const merge = Math.min(1, since / 60);
      set(bead, { rx: BEAD * (1 + 0.6 * merge), ry: BEAD * 1.4 * (1 - merge), cy: LINE_Y - 1 });
      bead.style.opacity = (1 - merge).toFixed(3);
      // A short length of blue spreads from where it landed, past the line's ends if they are near, and fades
      const fade = (1 - since / SETTLE_MS) ** 1.6;
      const reach = 3 + 61 * easeOut(Math.min(1, since / 720));
      const from = Math.max(PAD, cx - reach);
      const to = Math.min(PAD + width, cx + reach);
      tint.style.strokeDasharray = `0 ${(from - PAD).toFixed(2)} ${Math.max(0, to - from).toFixed(2)} 99999`;
      tint.style.opacity = (0.95 * fade).toFixed(3);
      set(left, { x1: PAD - Math.max(0, PAD - (cx - reach)) });
      set(right, { x2: PAD + width + Math.max(0, cx + reach - (PAD + width)) });
      const edge = (0.55 * fade).toFixed(3);
      left.style.opacity = edge;
      right.style.opacity = edge;
      const ripple = easeOut(Math.min(1, since / 900));
      set(ring, { rx: 3 + 42 * ripple, ry: 0.8 + 3.6 * ripple });
      ring.style.opacity = (0.5 * (1 - ripple)).toFixed(3);
      // The line takes it like a surface: one soft give, one smaller rise, then level again
      fall.dip = 3.2 * Math.exp(-since / 170) * Math.sin((2 * Math.PI * since) / 280);
      return true;
    };

    const tick = (now: number) => {
      falls = falls.filter((fall) => {
        if (step(fall, now - fall.start)) {
          return true;
        }
        fall.group.remove();
        return false;
      });
      const d = bent();
      rest.setAttribute('d', d);
      for (const fall of falls) {
        fall.tint.setAttribute('d', d);
      }
      host.dataset.state = falls.length > 0 ? 'moving' : 'still';
      frame = falls.length > 0 ? requestAnimationFrame(tick) : 0;
    };

    engine.current = (at, reducedMotion) => {
      const cx = PAD + width * Math.min(1, Math.max(0, at));
      const group = draw('g');
      const tint = draw('path', { class: 'sz-drop-tint', d: rest.getAttribute('d')! });
      tint.style.opacity = '0';
      group.append(tint);
      let motion: Fall['motion'] = null;
      if (!reducedMotion) {
        motion = {
          ring: draw('ellipse', { class: 'sz-drop-ring', cx, cy: LINE_Y, rx: 0, ry: 0 }),
          left: draw('line', { class: 'sz-drop-tint', x1: PAD, x2: PAD, y1: LINE_Y, y2: LINE_Y }),
          right: draw('line', { class: 'sz-drop-tint', x1: PAD + width, x2: PAD + width, y1: LINE_Y, y2: LINE_Y }),
          bead: draw('ellipse', { class: 'sz-drop-bead', cx, cy: LINE_Y - FALL, rx: 0, ry: 0 }),
        };
        for (const el of [motion.ring, motion.left, motion.right]) {
          el.style.opacity = '0';
        }
        group.append(motion.ring, motion.left, motion.right, motion.bead);
      }
      svg.append(group);
      falls.push({ start: performance.now(), cx, group, tint, dip: 0, motion });
      fallen += 1;
      host.dataset.drops = String(fallen);
      host.dataset.state = 'moving';
      frame ||= requestAnimationFrame(tick);
    };

    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(host);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      for (const fall of falls) {
        fall.group.remove();
      }
      engine.current = null;
    };
  }, []);

  useImperativeHandle(ref, () => ({ drop: (at) => engine.current?.(at, reducedRef.current) }), []);

  return (
    <span
      ref={hostRef}
      className={`sz-drop-line ${className}`}
      data-testid={testId}
      data-state="still"
      data-drops="0"
      aria-hidden="true"
    >
      <svg>
        <path className="sz-drop-rest" />
      </svg>
    </span>
  );
}
