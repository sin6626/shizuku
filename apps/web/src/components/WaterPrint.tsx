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

export interface LoginPicture {
  readonly src: string;
  /** The ThumbHash as an image: shown in blue and white while the picture itself loads. */
  readonly placeholder: string | null;
}

export interface WaterPrintProps {
  /** Null while the server has not said which picture yet; the wall stays empty and pale. */
  readonly picture: LoginPicture | null;
  /** Drops that have fallen on their own; raising it lets one more fall. */
  readonly drips: number;
  /** The whole picture takes its colour, e.g. once signing in has started. */
  readonly flooded: boolean;
  readonly onLoad: () => void;
  readonly onError: () => void;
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
export function WaterPrint({ picture, drips, flooded, onLoad, onError }: WaterPrintProps) {
  const maskId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [wets, setWets] = useState<readonly Wet[]>([]);
  const [loaded, setLoaded] = useState(false);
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

  // Water only falls on a picture that is there to take it
  useEffect(() => {
    if (!loaded) {
      return;
    }
    for (; fallen.current < drips; fallen.current += 1) {
      const at = dropPoint(fallen.current);
      add(at.x, at.y, 0.22 + 0.1 * ((fallen.current * 0.37) % 1));
    }
  }, [drips, loaded]);

  useEffect(() => {
    if (flooded) {
      add(0.5, 0.5, 1.6, true);
    } else {
      // Back from a provider's page: the picture is as it was before signing in started
      setWets((prev) => (prev.some((wet) => wet.flood) ? prev.filter((wet) => !wet.flood) : prev));
    }
  }, [flooded]);

  const size = Math.sqrt(box.w * box.h);
  const inks = box.w > 0 && loaded ? stainImages() : [];

  return (
    <div
      ref={ref}
      className="sz-water"
      aria-hidden="true"
      data-ready={picture !== null && (picture.placeholder !== null || loaded)}
      data-loaded={loaded}
      onClick={(event) => {
        if (!loaded) {
          return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        add(
          (event.clientX - rect.left) / rect.width,
          (event.clientY - rect.top) / rect.height,
          0.22 + 0.1 * Math.random(),
        );
      }}
    >
      {picture && (
        <div className="sz-water-ink">
          {/* Shadow and picture are stacked first and screened onto the blue once: two screened
              layers would add up, and darken while one fades into the other */}
          <div className="sz-mono sz-water-mono">
            {picture.placeholder && (
              <img src={picture.placeholder} alt="" className="sz-water-shadow" draggable={false} />
            )}
            <img
              src={picture.src}
              alt=""
              className="sz-water-sharp"
              draggable={false}
              onLoad={() => {
                setLoaded(true);
                onLoad();
              }}
              onError={onError}
            />
          </div>
        </div>
      )}
      {picture && loaded && box.w > 0 && (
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
            href={picture.src}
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
