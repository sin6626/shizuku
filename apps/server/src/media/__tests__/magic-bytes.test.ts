import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { detectImageMagicBytes } from '../magic-bytes.js';

describe('detectImageMagicBytes', () => {
  it('detects real JPEG, PNG, GIF, and WebP buffers encoded by sharp', async () => {
    const base = sharp({
      create: { width: 16, height: 16, channels: 4, background: { r: 10, g: 83, b: 190, alpha: 1 } },
    });

    const [jpegBuf, pngBuf, gifBuf, webpBuf] = await Promise.all([
      base.clone().jpeg().toBuffer(),
      base.clone().png().toBuffer(),
      base.clone().gif().toBuffer(),
      base.clone().webp().toBuffer(),
    ]);

    expect(detectImageMagicBytes(jpegBuf)).toEqual({
      mimeType: 'image/jpeg',
      mediaType: 'image',
      extension: 'jpg',
    });
    expect(detectImageMagicBytes(pngBuf)).toEqual({
      mimeType: 'image/png',
      mediaType: 'image',
      extension: 'png',
    });
    expect(detectImageMagicBytes(gifBuf)).toEqual({
      mimeType: 'image/gif',
      mediaType: 'gif',
      extension: 'gif',
    });
    expect(detectImageMagicBytes(webpBuf)).toEqual({
      mimeType: 'image/webp',
      mediaType: 'image',
      extension: 'webp',
    });
  });

  it('rejects malformed RIFF....WEPV header bytes', () => {
    const bogus = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x50, 0x56, 0x00, 0x00,
    ]);
    expect(detectImageMagicBytes(bogus)).toBeNull();
  });
});
