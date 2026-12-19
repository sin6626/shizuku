import { describe, expect, it } from 'vitest';

import { soakEase, soakOutline, soakPhases } from '../lib/soak';

/** A fixed run of random numbers, so every run of the test sees the same edges. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 2 ** 32;
    return state / 2 ** 32;
  };
}

function points(d: string): [number, number][] {
  return [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

/** Even-odd ray casting. */
function inside([px, py]: [number, number], polygon: [number, number][]): boolean {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]!;
    const [xj, yj] = polygon[j]!;
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      hit = !hit;
    }
  }
  return hit;
}

describe('the soak between the wall and the library', () => {
  it('eases from 0 to 1, slow at both ends', () => {
    expect(soakEase(0)).toBe(0);
    expect(soakEase(1)).toBe(1);
    expect(soakEase(0.5)).toBeCloseTo(0.5);
    expect(soakEase(0.1)).toBeLessThan(0.1);
    expect(soakEase(0.9)).toBeGreaterThan(0.9);
  });

  it('starts as nothing at the point pressed', () => {
    const outline = points(soakOutline(1411, 32, 1700, 0, soakPhases(seeded(1)), 0));
    expect(outline.every(([x, y]) => x === 1411 && y === 32)).toBe(true);
  });

  it('covers every corner of the screen when it is done, whatever its edge and wherever it starts', () => {
    const screens = [
      { w: 1440, h: 900, x: 1411, y: 32 },
      { w: 1440, h: 900, x: 60, y: 795 },
      { w: 390, h: 844, x: 366, y: 30 },
    ];
    for (const { w, h, x, y } of screens) {
      const reach = Math.hypot(Math.max(x, w - x), Math.max(y, h - y));
      const random = seeded(w * h);
      for (let run = 0; run < 20; run++) {
        const outline = points(soakOutline(x, y, reach, 1, soakPhases(random), run * 97));
        for (const corner of [[0, 0], [w, 0], [0, h], [w, h]] as [number, number][]) {
          expect(inside(corner, outline)).toBe(true);
        }
      }
    }
  });

  it('its nearest edge does not draw back as it settles', () => {
    const phases = soakPhases(seeded(7));
    const reachAt = (p: number) =>
      Math.min(...points(soakOutline(700, 450, 900, p, phases, p * 680)).map(([x, y]) => Math.hypot(x - 700, y - 450)));
    for (let p = 0.8; p < 1; p += 0.02) {
      expect(reachAt(p + 0.02)).toBeGreaterThanOrEqual(reachAt(p) - 0.2);
    }
  });

  it('has an uneven edge, not a circle', () => {
    const outline = points(soakOutline(500, 400, 600, 0.6, [0, 1, 2, 3], 0));
    const radii = outline.map(([x, y]) => Math.hypot(x - 500, y - 400));
    expect(Math.max(...radii) / Math.min(...radii)).toBeGreaterThan(1.1);
  });
});
