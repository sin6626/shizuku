import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Components that show pictures from the public bucket (lib/public-image.ts). */
const PUBLIC_PICTURES = [
  'components/MediaPrint.tsx',
  'components/MediaLightbox.tsx',
  'components/HallView.tsx',
  'components/Colophon.tsx',
  'components/ui/toaster.tsx',
];

describe('public pictures load one way', () => {
  // One public address loaded both with and without CORS is cached twice, and copying downloads it again
  it.each(PUBLIC_PICTURES)('every <img> in %s says how it crosses origins', (file) => {
    const source = readFileSync(path.join(SRC, file), 'utf8');
    const images = source.match(/<img\b[^>]*?\/>/gs) ?? [];
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) {
      expect(image, `${file}: ${image.replace(/\s+/g, ' ')}`).toMatch(/\bcrossOrigin=/);
    }
  });
});
