const PALETTE_SIZE = 5;
const SAMPLE_EDGE = 64;
const MIN_DISTANCE = 42;

const paletteCache = new Map<string, readonly string[]>();

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

/** Picks up to five clearly different colours from RGBA pixels, most common first. */
export function pickPalette(rgba: Uint8ClampedArray | readonly number[], size = PALETTE_SIZE): string[] {
  const buckets = new Map<number, { r: number; g: number; b: number; n: number }>();
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3]! < 128) {
      continue;
    }
    const [r, g, b] = [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0 };
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    bucket.n += 1;
    buckets.set(key, bucket);
  }

  const ranked = [...buckets.values()]
    .map(({ r, g, b, n }) => ({ r: r / n, g: g / n, b: b / n, n }))
    // A small vivid area says more about a picture than a third shade of the same grey.
    .sort((a, z) => weight(z) - weight(a));

  const picked: typeof ranked = [];
  for (const color of ranked) {
    const distinct = picked.every(
      (other) => Math.hypot(color.r - other.r, color.g - other.g, color.b - other.b) >= MIN_DISTANCE,
    );
    if (distinct) {
      picked.push(color);
    }
    if (picked.length === size) {
      break;
    }
  }
  return picked.map(({ r, g, b }) => toHex(r, g, b));
}

function weight({ r, g, b, n }: { r: number; g: number; b: number; n: number }): number {
  const saturation = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
  return n * (1 + saturation * 2);
}

/** Reads the palette from a thumbnail in the browser; the API only stores one dominant colour. */
export async function loadPalette(thumbUrl: string, signal: AbortSignal): Promise<readonly string[]> {
  const cacheKey = thumbUrl.split('?')[0]!;
  const cached = paletteCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const response = await fetch(thumbUrl, { mode: 'cors', credentials: 'omit', signal });
  if (!response.ok) {
    throw new Error(`Thumbnail request failed with HTTP ${response.status}`);
  }
  const bitmap = await createImageBitmap(await response.blob());
  try {
    const canvas = document.createElement('canvas');
    canvas.width = SAMPLE_EDGE;
    canvas.height = SAMPLE_EDGE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      throw new Error('Canvas 2D is unavailable');
    }
    context.drawImage(bitmap, 0, 0, SAMPLE_EDGE, SAMPLE_EDGE);
    const palette = pickPalette(context.getImageData(0, 0, SAMPLE_EDGE, SAMPLE_EDGE).data);
    paletteCache.set(cacheKey, palette);
    return palette;
  } finally {
    bitmap.close();
  }
}
