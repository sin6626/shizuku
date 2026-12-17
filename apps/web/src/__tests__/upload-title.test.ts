import { describe, expect, it } from 'vitest';

import { titleFromFileName } from '../lib/upload';

describe('upload titles', () => {
  it('drops the names cameras, phones and the clipboard make up', () => {
    for (const name of [
      'image.png',
      'image (1).png',
      'IMG_1234.JPG',
      'IMG-20251201-WA0001.jpg',
      'DSC_0001.jpg',
      'PXL_20251201_123456789.jpg',
      'PXL_20251201_123456789.MP.jpg',
      'IMG_1234 (1).JPG',
      'Screenshot 2025-12-01 at 10.30.00.png',
      'Screen Shot 2025-12-01 at 10.30.00.png',
      'Screenshot_20251201-103000.png',
      '屏幕截图 2025-12-01 103000.png',
      '截屏2025-12-01 10.30.00.png',
      '截图.png',
      'Pasted image 20251201103000.png',
      'photo_2025-12-01 12.30.45.jpg',
      'mmexport1701234567890.jpg',
      '20251201_103000.jpg',
      '1701234567890.png',
      '3f2a9c1e-7b4d-4e8a-9c2f-1a2b3c4d5e6f.webp',
      'a8f3c9e1b2d4f6a7c8e9.jpg',
      '   ',
    ]) {
      expect(titleFromFileName(name), name).toBeNull();
    }
  });

  it('keeps names a person gave', () => {
    expect(titleFromFileName('Moonlight Study.png')).toBe('Moonlight Study');
    expect(titleFromFileName('三只水母.jpg')).toBe('三只水母');
    expect(titleFromFileName('images of kyoto.jpg')).toBe('images of kyoto');
    expect(titleFromFileName('截图工具教程.png')).toBe('截图工具教程');
    expect(titleFromFileName('2049 poster.jpg')).toBe('2049 poster');
    expect(titleFromFileName('photo 2024 kyoto trip.jpg')).toBe('photo 2024 kyoto trip');
    expect(titleFromFileName('Img2Img result.png')).toBe('Img2Img result');
    expect(titleFromFileName('Pic 1 of my cat.jpg')).toBe('Pic 1 of my cat');
  });

  it('answers at once for a long crafted name', () => {
    const start = performance.now();
    titleFromFileName('img1' + '_wa1'.repeat(60) + '!.png');
    expect(performance.now() - start).toBeLessThan(50);
  });
});
