import { describe, expect, it } from 'vitest';

import { WATER_LOOKS, brightest, toHex, type Rgb } from '../lib/water';

/** WCAG relative luminance of an sRGB colour, each channel 0-1. */
function luminance([r, g, b]: Rgb): number {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

describe('the water behind the public wall', () => {
  it.each([
    ['wall', 'light'],
    ['wall', 'dark'],
    ['viewer', 'light'],
    ['viewer', 'dark'],
  ] as const)(
    'keeps white text at 4.5:1 or better against the %s water\'s brightest colour in %s',
    (kind, theme) => {
      const light = luminance(brightest(WATER_LOOKS[kind][theme]));
      expect(light).toBeLessThanOrEqual(0.18);
      expect(1.05 / (light + 0.05)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it('is the blue the page was designed on, and a night slate in dark', () => {
    expect(toHex(WATER_LOOKS.wall.light.deep)).toBe('#0b4f9e');
    expect(toHex(WATER_LOOKS.wall.dark.deep)).toBe('#0a1a2e');
  });

  it('keeps the hall floor pale in light, so its reflections read on it', () => {
    expect(luminance(WATER_LOOKS.floor.light.deep)).toBeGreaterThan(0.9);
    expect(luminance(brightest(WATER_LOOKS.floor.light))).toBeGreaterThan(0.45);
  });
});
