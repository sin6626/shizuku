import { describe, expect, it } from 'vitest';

import { computeSpreads, spreadOptionsFor } from '../lib/gallery-layout';
import { cameraAt, LABEL_WIDTH, neighbourTowards, rectOnScreen, standBefore } from '../lib/wall-camera';

const items = Array.from({ length: 24 }, (_, i) => {
  const [width, height] = [
    [1200, 1500],
    [1500, 1000],
    [1254, 1254],
    [440, 1024],
    [1600, 900],
  ][i % 5]!;
  return { id: `m${i}`, width: width!, height: height! };
});
const { tiles } = computeSpreads(items, 1428, spreadOptionsFor(1428, 900));
const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };

describe('wall camera', () => {
  it('starts exactly on the picture that was clicked and keeps the rest of the wall in place', () => {
    const at = { left: 6, top: 68, width: tiles[0]!.w, height: tiles[0]!.h };
    const camera = cameraAt(tiles[0]!, at);
    expect(rectOnScreen(tiles[0]!, camera)).toEqual(at);
    expect(rectOnScreen(tiles[3]!, camera).left).toBeCloseTo(6 + tiles[3]!.x, 6);
    expect(rectOnScreen(tiles[3]!, camera).top).toBeCloseTo(68 + tiles[3]!.y, 6);
  });

  it.each([
    ['desktop', desktop],
    ['phone', phone],
  ])('shows every picture whole on %s, with and without its label', (_, viewport) => {
    for (const tile of tiles) {
      for (const labelled of [false, true]) {
        const rect = rectOnScreen(tile, standBefore(tile, viewport, labelled));
        expect(rect.left).toBeGreaterThanOrEqual(0);
        expect(rect.top).toBeGreaterThanOrEqual(0);
        expect(rect.left + rect.width).toBeLessThanOrEqual(viewport.width);
        expect(rect.top + rect.height).toBeLessThanOrEqual(viewport.height);
        expect(rect.width / rect.height).toBeCloseTo(tile.w / tile.h, 5);
      }
    }
  });

  it('opens blank wall for the label without any picture reaching into it', () => {
    for (const [i, tile] of tiles.entries()) {
      const camera = standBefore(tile, desktop, true);
      const here = rectOnScreen(tile, camera);
      const right = here.left + here.width;
      for (const [j, other] of tiles.entries()) {
        const rect = rectOnScreen(other, camera);
        const sameHeight = rect.top < here.top + here.height - 1 && rect.top + rect.height > here.top + 1;
        if (i !== j && sameHeight) {
          expect(rect.left >= right + LABEL_WIDTH - 1 || rect.left + rect.width <= here.left + 1).toBe(true);
        }
      }
    }
  });

  it('walks to the picture that really hangs there, and reaches every picture', () => {
    const wall = [
      { item: 'a', x: 0, y: 0, w: 100, h: 200 },
      { item: 'b', x: 106, y: 0, w: 100, h: 97 },
      { item: 'c', x: 106, y: 103, w: 100, h: 97 },
      { item: 'd', x: 0, y: 206, w: 206, h: 100 },
    ];
    expect(neighbourTowards(wall, 1, 0, 1)).toBe(2);
    expect(neighbourTowards(wall, 2, -1, 0)).toBe(0);
    expect(neighbourTowards(wall, 0, 0, 1)).toBe(3);
    expect(neighbourTowards(wall, 2, 1, 0)).toBe(3);
    expect(neighbourTowards(wall, 0, -1, 0)).toBe(-1);
    expect(neighbourTowards(wall, 3, 1, 0)).toBe(-1);
    expect(neighbourTowards(wall, 0, 0, -1)).toBe(-1);

    const seen = new Set([0]);
    const queue = [0];
    while (queue.length > 0) {
      const from = queue.pop()!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const next = neighbourTowards(tiles, from, dx, dy);
        if (next >= 0 && !seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    expect(seen.size).toBe(tiles.length);
  });
});
