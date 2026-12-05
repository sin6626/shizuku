import { describe, expect, it } from 'vitest';

import { dropPoint, stainAlpha } from '../lib/water-stain';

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
});
