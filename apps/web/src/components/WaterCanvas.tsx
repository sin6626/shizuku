import { useEffect, useRef, type MutableRefObject } from 'react';

import { useReducedMotionFlag } from '../lib/motion';
import { THEME_CANVAS, currentTheme, useTheme } from '../lib/theme';
import {
  FLOOR_LOOKS,
  WATER_LOOKS,
  startFloor,
  startWater,
  toHex,
  type FloorHandle,
  type WaterHandle,
  type WaterKind,
} from '../lib/water';

/**
 * Moving water behind a public page (styles/water.css pins it): `wall` fills the screen behind the wall's pictures,
 * `viewer` lies behind the public viewer. It takes the look of the theme and goes on to the other one with it, and
 * stands still when motion is reduced. The canvas is made here, not rendered, so that starting the water again (a
 * change of motion setting, or React's double mount) always gets a canvas no renderer has claimed.
 */
export function WaterCanvas({ kind }: { readonly kind: WaterKind }) {
  const { theme } = useTheme();
  const still = useReducedMotionFlag();
  const holder = useRef<HTMLDivElement>(null);
  const water = useRef<WaterHandle | null>(null);
  const look = WATER_LOOKS[kind][theme];
  const lookNow = useRef(look);
  lookNow.current = look;

  useEffect(() => {
    const canvas = document.createElement('canvas');
    holder.current!.append(canvas);
    water.current = startWater(canvas, lookNow.current, { still });
    return () => {
      water.current?.stop();
      water.current = null;
      canvas.remove();
    };
  }, [still]);

  useEffect(() => {
    water.current?.setLook(look);
  }, [look]);

  // Behind the wall the page's own edges are water too: the overscroll, and the browser's bar colour
  useEffect(() => {
    if (kind !== 'wall') {
      return;
    }
    const deep = toHex(look.deep);
    const meta = document.querySelector('meta[name="theme-color"]');
    document.documentElement.style.setProperty('--water-deep', deep);
    meta?.setAttribute('content', deep);
    return () => {
      document.documentElement.style.removeProperty('--water-deep');
      meta?.setAttribute('content', THEME_CANVAS[currentTheme()]);
    };
  }, [kind, look]);

  return <div ref={holder} className="sz-water" data-kind={kind} aria-hidden="true" />;
}

/**
 * The hall's floor (styles/water.css lays it under the horizon). It has no clock of its own: the hall's walk hands it
 * every frame through `floor` (HallView), so the water and the reflections in it move in the same frame as the works.
 * `onRefused` hears of each thumbnail the GPU may not read, whose reflection the floor cannot draw.
 */
export function FloorWater({
  floor,
  onRefused,
}: {
  readonly floor: MutableRefObject<FloorHandle | null>;
  readonly onRefused: (src: string) => void;
}) {
  const { theme } = useTheme();
  const still = useReducedMotionFlag();
  const holder = useRef<HTMLDivElement>(null);
  const look = FLOOR_LOOKS[theme];
  const lookNow = useRef(look);
  lookNow.current = look;
  const refusedNow = useRef(onRefused);
  refusedNow.current = onRefused;

  useEffect(() => {
    const canvas = document.createElement('canvas');
    holder.current!.append(canvas);
    const handle = startFloor(canvas, lookNow.current, { still, refused: (src) => refusedNow.current(src) });
    floor.current = handle;
    return () => {
      handle.stop();
      if (floor.current === handle) {
        floor.current = null;
      }
      canvas.remove();
    };
  }, [floor, still]);

  useEffect(() => {
    floor.current?.setLook(look);
  }, [floor, look]);

  return <div ref={holder} className="sz-water" data-kind="floor" aria-hidden="true" />;
}
