import { describe, expect, it } from 'vitest';

import { riseLine, riseOutline, risePhases } from '../lib/theme-rise';

const W = 1440;
const H = 900;

function points(polygon: string): [number, number][] {
  return [...polygon.matchAll(/(-?[\d.]+)px (-?[\d.]+)px/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

/** The surface only: the polygon without its two closing corners along the bottom. */
const surface = (polygon: string) => points(polygon).slice(0, -2);

const PHASES = risePhases(() => 0.37);

describe('the theme rising like water', () => {
  it('covers nothing at the start: the whole surface is at or below the foot of the page', () => {
    for (const ms of [0, 130, 400]) {
      expect(surface(riseOutline(0, W, H, ms, PHASES)).every(([, y]) => y >= H)).toBe(true);
    }
  });

  it('covers everything at the end: the whole surface is at or above the top, wave and all', () => {
    for (const ms of [820, 1500, 9000]) {
      expect(surface(riseOutline(1, W, H, ms, PHASES)).every(([, y]) => y <= 0)).toBe(true);
    }
  });

  it('lets the wave die away: flat at the end, wavering in the middle', () => {
    const spread = (progress: number) => {
      const ys = surface(riseOutline(progress, W, H, 400, PHASES)).map(([, y]) => y);
      return Math.max(...ys) - Math.min(...ys);
    };
    expect(spread(1)).toBe(0);
    expect(spread(0.5)).toBeGreaterThan(4);
    expect(spread(0.9)).toBeLessThan(spread(0.5));
  });

  it('rises: the level only goes up as the progress grows', () => {
    const mean = (progress: number) => {
      const ys = surface(riseOutline(progress, W, H, 0, PHASES)).map(([, y]) => y);
      return ys.reduce((sum, y) => sum + y, 0) / ys.length;
    };
    const levels = [0, 0.2, 0.4, 0.6, 0.8, 1].map(mean);
    expect(levels.every((level, i) => i === 0 || level < levels[i - 1]!)).toBe(true);
  });

  it('closes along the bottom and spans the page edge to edge', () => {
    const outline = riseOutline(0.4, W, H, 200, PHASES);
    const all = points(outline);
    expect(all.at(-2)).toEqual([W, H]);
    expect(all.at(-1)).toEqual([0, H]);
    const edge = surface(outline);
    expect(edge[0]![0]).toBe(0);
    expect(edge.at(-1)![0]).toBe(W);
    expect(outline.startsWith('polygon(')).toBe(true);
  });

  it('draws the line along the same surface', () => {
    const line = riseLine(0.4, W, H, 200, PHASES);
    expect(line.startsWith('M')).toBe(true);
    expect(line.split('L')).toHaveLength(surface(riseOutline(0.4, W, H, 200, PHASES)).length);
  });
});
