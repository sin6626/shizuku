import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { FLOOR_LOOKS, WATER_LOOKS, brightest, toHex, type Rgb } from '../lib/water';

const STYLES = path.resolve(__dirname, '..');
const token = (file: string, name: string) =>
  readFileSync(path.join(STYLES, file), 'utf8').match(new RegExp(`${name}: (#[0-9a-f]{6});`))?.[1];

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

});

describe("the hall's floor", () => {
  it('meets the wall in the wall\'s own colour, so there is no band\'s edge at the horizon', () => {
    expect(toHex(FLOOR_LOOKS.light.top)).toBe(token('index.css', '--color-hall'));
    expect(toHex(FLOOR_LOOKS.dark.top)).toBe(token('styles/dark.css', '--color-hall'));
  });

  it.each(['light', 'dark'] as const)('goes a shade deeper towards the viewer in %s, and stays a quiet floor', (theme) => {
    const look = FLOOR_LOOKS[theme];
    expect(luminance(look.deep)).toBeLessThan(luminance(look.top));
    expect(luminance(look.top) - luminance(look.deep)).toBeLessThan(0.08);
    // Pale enough in light for a reflection to read on it, near black at night
    expect(luminance(look.deep)).toBeGreaterThan(theme === 'light' ? 0.8 : 0);
    expect(luminance(look.deep)).toBeLessThan(theme === 'light' ? 1 : 0.02);
  });
});
