import { describe, expect, it } from 'vitest';

import { dropPoint, soak, stainAlpha } from '../lib/water-stain';

describe('login water stains', () => {
  it('soaks the middle of every stain and leaves its corners dry', () => {
    for (const seed of [5, 18, 31, 44]) {
      expect(stainAlpha(0, 0, seed)).toBeGreaterThan(0.99);
      expect(stainAlpha(1, 1, seed)).toBe(0);
      expect(stainAlpha(-1, 1, seed)).toBe(0);
    }
  });

  it('drops land inside the picture, away from its edges', () => {
    for (let n = 0; n < 60; n += 1) {
      const { x, y } = dropPoint(n);
      expect(x).toBeGreaterThanOrEqual(0.14);
      expect(x).toBeLessThanOrEqual(0.86);
      expect(y).toBeGreaterThanOrEqual(0.16);
      expect(y).toBeLessThanOrEqual(0.84);
    }
  });

  it('never dries a stain out: past the cap new drops just leave no mark', () => {
    let stains: readonly number[] = [];
    for (let n = 0; n < 50; n += 1) {
      const next = soak(stains, n, 40);
      expect(next.slice(0, stains.length)).toEqual(stains);
      stains = next;
    }
    expect(stains).toHaveLength(40);
    expect(stains[0]).toBe(0);
  });
});
