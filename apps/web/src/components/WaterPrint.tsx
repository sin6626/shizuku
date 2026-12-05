import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { dropPoint, stainImages } from '../lib/water-stain';
import { Drop } from './Drop';

interface Wet {
  readonly id: number;
  /** Centre as fractions of the picture, so a resize keeps every stain in place. */
  readonly x: number;
  readonly y: number;
  /** Radius as a fraction of sqrt(width * height). */
  readonly r: number;
  readonly flood: boolean;
}

const MAX_WETS = 40;

export interface WaterPrintProps {
  readonly src: string;
  /** Drops that have fallen on their own; raising it lets one more fall. */
  readonly drips: number;
  /** The whole picture takes its colour, e.g. once signing in has started. */
  readonly flooded: boolean;
}

/** Water is still dry on its first frame and soaks in on the next, so the change can be animated. */
function useSoaked(): boolean {
  const [soaked, setSoaked] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setSoaked(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return soaked;
}

function Flood({ w, h }: { w: number; h: number }) {
  return <rect width={w} height={h} fill="#fff" className="sz-flood" data-soaked={useSoaked()} />;
}

/** One stain, soaking outwards from where the drop fell. */
function Stain({ wet, size, href }: { wet: Wet; size: number; href: string }) {
  const soaked = useSoaked();
  const r = wet.r * size;
  return (
    <image
      href={href}
      x={-r}
      y={-r}
      width={r * 2}
      height={r * 2}
      className="sz-stain"
      data-flood={wet.flood}
      data-soaked={soaked}
    />
  );
}

/** A picture in blue and white. Wherever water falls, its colour comes through. */
export function WaterPrint({ src, drips, flooded }: WaterPrintProps) {
  const maskId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [wets, setWets] = useState<readonly Wet[]>([]);
  const fallen = useRef(0);
  const nextId = useRef(0);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setBox({ w: entry.contentRect.width, h: entry.contentRect.height });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // ponytail: a fixed cap; past it the oldest stains dry out, which nobody can see under 40 others
  const add = (x: number, y: number, r: number, flood = false) =>
    setWets((prev) => [...prev, { id: (nextId.current += 1), x, y, r, flood }].slice(-MAX_WETS));

  useEffect(() => {
    for (; fallen.current < drips; fallen.current += 1) {
      const at = dropPoint(fallen.current);
      add(at.x, at.y, 0.22 + 0.1 * ((fallen.current * 0.37) % 1));
    }
  }, [drips]);

  useEffect(() => {
    if (flooded) {
      add(0.5, 0.5, 1.6, true);
    }
  }, [flooded]);

  const size = Math.sqrt(box.w * box.h);
  const inks = box.w > 0 ? stainImages() : [];

  return (
    <div
      ref={ref}
      className="sz-water"
      aria-hidden="true"
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        add(
          (event.clientX - rect.left) / rect.width,
          (event.clientY - rect.top) / rect.height,
          0.22 + 0.1 * Math.random(),
        );
      }}
    >
      <img src={src} alt="" className="sz-mono" draggable={false} />
      {box.w > 0 && (
        <svg viewBox={`0 0 ${box.w} ${box.h}`} preserveAspectRatio="none">
          <mask id={maskId}>
            {wets.map((wet) => (
              <g key={wet.id} transform={`translate(${wet.x * box.w} ${wet.y * box.h})`}>
                <Stain wet={wet} size={size} href={inks[wet.id % inks.length]!} />
              </g>
            ))}
            {flooded && <Flood w={box.w} h={box.h} />}
          </mask>
          <image
            href={src}
            width={box.w}
            height={box.h}
            preserveAspectRatio="xMidYMid slice"
            mask={`url(#${CSS.escape(maskId)})`}
          />
        </svg>
      )}
      {box.w > 0 &&
        wets.map(
          (wet) =>
            !wet.flood && (
              <span
                key={wet.id}
                className="sz-water-fall"
                style={{ left: wet.x * box.w - 7, top: wet.y * box.h - 18 }}
              >
                <Drop size={14} />
              </span>
            ),
        )}
    </div>
  );
}
