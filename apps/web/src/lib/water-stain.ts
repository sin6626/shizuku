/** Water on a cyanotype: where a drop lands, the picture's colour comes through. */

function hash(x: number, y: number, seed: number): number {
  const v = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return v - Math.floor(v);
}

function noise(x: number, y: number, seed: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const f = x - i;
  const g = y - j;
  const u = f * f * (3 - 2 * f);
  const v = g * g * (3 - 2 * g);
  const top = hash(i, j, seed) * (1 - u) + hash(i + 1, j, seed) * u;
  const bottom = hash(i, j + 1, seed) * (1 - u) + hash(i + 1, j + 1, seed) * u;
  return top * (1 - v) + bottom * v;
}

function fbm(x: number, y: number, seed: number): number {
  return (
    noise(x, y, seed) * 0.5 +
    noise(x * 2, y * 2, seed + 1) * 0.26 +
    noise(x * 4, y * 4, seed + 2) * 0.14 +
    noise(x * 9, y * 9, seed + 3) * 0.1
  );
}

function smoothstep(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/**
 * Opacity of a stain at (u, v), both in [-1, 1] from its centre: soaked in the middle,
 * a paler wet rim, dry beyond a ragged edge.
 */
export function stainAlpha(u: number, v: number, seed: number): number {
  const r = Math.hypot(u, v) + (fbm(u * 2.2 + 9, v * 2.2 + 9, seed) - 0.5) * 0.62;
  return smoothstep(0.74, 0.7, r) * 0.42 + smoothstep(0.64, 0.5, r) * 0.58;
}

const STAIN_SIZE = 192;
let stains: readonly string[] | null = null;

/** Four white stains on transparent, as data URLs for an SVG mask. Drawn once per page. */
export function stainImages(): readonly string[] {
  if (stains) {
    return stains;
  }
  stains = [5, 18, 31, 44].map((seed) => {
    const canvas = document.createElement('canvas');
    canvas.width = STAIN_SIZE;
    canvas.height = STAIN_SIZE;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Canvas 2D is unavailable, so the login picture cannot be drawn');
    }
    const image = context.createImageData(STAIN_SIZE, STAIN_SIZE);
    for (let y = 0; y < STAIN_SIZE; y += 1) {
      for (let x = 0; x < STAIN_SIZE; x += 1) {
        const offset = (y * STAIN_SIZE + x) * 4;
        image.data[offset] = 255;
        image.data[offset + 1] = 255;
        image.data[offset + 2] = 255;
        image.data[offset + 3] = Math.round(
          255 * stainAlpha((x / STAIN_SIZE) * 2 - 1, (y / STAIN_SIZE) * 2 - 1, seed),
        );
      }
    }
    context.putImageData(image, 0, 0);
    return canvas.toDataURL();
  });
  return stains;
}

/** Enough stains to soak any picture several times over; the mask stays cheap to redraw below it. */
export const MAX_STAINS = 160;

/**
 * Water only adds up: a stain, once there, stays. Past the cap a drop still falls but leaves no new
 * stain (the picture is soaked long before). Dropping the oldest instead turned soaked areas back to
 * blue and white the longer someone played with the picture.
 */
export function soak<T>(stains: readonly T[], stain: T, cap = MAX_STAINS): readonly T[] {
  return stains.length >= cap ? stains : [...stains, stain];
}

/** Where the n-th drop falls, as fractions of the picture: spread out, never at the very edge. */
export function dropPoint(n: number): { readonly x: number; readonly y: number } {
  const frac = (value: number) => value - Math.floor(value);
  return { x: 0.14 + 0.72 * frac(n * 0.618 + 0.42), y: 0.16 + 0.68 * frac(n * 0.755 + 0.4) };
}
