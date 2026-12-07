import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { copyImageUrlToClipboard } from '../lib/clipboard';
import {
  clampPan,
  clampZoom,
  computeFlipDelta,
  formatFileSize,
  hangAround,
  isRectWithinViewport,
  LABEL_WIDTH,
  placeSign,
  sanitizeExternalUrl,
  standAt,
  type RectBox,
} from '../lib/lightbox-math';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('T10 Lightbox FLIP math, gestures, CORS clipboard copy, and visitor isolation', () => {
  it('computes exact 0px-deviation center-anchored FLIP deltas between origin and target rects', () => {
    const origin = { left: 1076, top: 96, width: 332, height: 221.33 };
    const target = { left: 88, top: 112, width: 924, height: 616 };

    const delta = computeFlipDelta(origin, target);
    expect(delta).not.toBeNull();
    expect(delta!.sx).toBeCloseTo(origin.width / target.width, 6);
    expect(delta!.sy).toBeCloseTo(origin.height / target.height, 6);

    // Reconstruct transformed edges of targetRect and verify 0.000px deviation from originRect
    const targetCenterX = target.left + target.width / 2;
    const targetCenterY = target.top + target.height / 2;
    const mappedWidth = target.width * delta!.sx;
    const mappedHeight = target.height * delta!.sy;
    const mappedLeft = targetCenterX + delta!.dx - mappedWidth / 2;
    const mappedTop = targetCenterY + delta!.dy - mappedHeight / 2;

    expect(mappedLeft).toBeCloseTo(origin.left, 5);
    expect(mappedTop).toBeCloseTo(origin.top, 5);
    expect(mappedWidth).toBeCloseTo(origin.width, 5);
    expect(mappedHeight).toBeCloseTo(origin.height, 5);

    expect(computeFlipDelta({ left: 0, top: 0, width: 0, height: 100 }, target)).toBeNull();
  });

  it.each([
    ['desktop', { width: 1440, height: 900 }, 96, 48],
    ['2K', { width: 2560, height: 1300 }, 96, 48],
    ['tablet', { width: 760, height: 1024 }, 96, 60],
    ['phone', { width: 390, height: 844 }, 24, 60],
  ])('stands every picture whole in the middle of a %s screen', (_, viewport, marginX, marginY) => {
    for (const picture of [
      { width: 1200, height: 1500 },
      { width: 1500, height: 1000 },
      { width: 440, height: 1024 },
      { width: 3000, height: 600 },
    ]) {
      const rect = standAt(picture, viewport, false);
      expect(rect.left + rect.width / 2).toBeCloseTo(viewport.width / 2, 5);
      expect(rect.top + rect.height / 2).toBeCloseTo(viewport.height / 2, 5);
      expect(rect.width / rect.height).toBeCloseTo(picture.width / picture.height, 5);
      // As large as the margins allow: one of the two sides touches them.
      expect(Math.min(rect.left - marginX, rect.top - marginY)).toBeCloseTo(0, 5);

      const labelled = standAt(picture, viewport, true);
      expect(labelled.top).toBeGreaterThanOrEqual(marginY - 0.01);
      expect(labelled.left).toBeGreaterThanOrEqual(marginX - 0.01);
      if (viewport.width > 860) {
        expect(labelled.left + labelled.width + LABEL_WIDTH).toBeLessThanOrEqual(viewport.width - marginX + 0.01);
      } else {
        expect(labelled.top + labelled.height).toBeLessThanOrEqual(viewport.height * 0.65);
      }
    }
  });

  it.each([
    ['desktop', { width: 1440, height: 900 }, 64],
    ['tablet', { width: 760, height: 1024 }, 64],
    ['phone', { width: 390, height: 844 }, 16],
  ])('shows a slice of the pictures before and after at the edges of a %s screen', (_, viewport, peek) => {
    const wall = [
      { width: 1200, height: 1500 },
      { width: 3000, height: 600 },
      { width: 440, height: 1024 },
      { width: 1500, height: 1000 },
      { width: 1254, height: 1254 },
    ];
    const overlap = (a: RectBox, b: RectBox) =>
      a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
    for (const labelled of [false, true]) {
      const bySide = new Map(hangAround(wall[2]!, wall, 2, viewport, labelled).map((h) => [h.side, h.rect]));
      // Only the nearest picture on each side is on screen, and only `peek` of it.
      expect(bySide.get(-1)!.left + bySide.get(-1)!.width).toBeCloseTo(peek, 5);
      expect(bySide.get(1)!.left).toBeCloseTo(viewport.width - peek, 5);
      expect(bySide.get(-2)!.left + bySide.get(-2)!.width).toBeLessThan(0);
      expect(bySide.get(2)!.left).toBeGreaterThan(viewport.width);

      for (const [index, picture] of wall.entries()) {
        const [shown, ...around] = hangAround(picture, wall, index, viewport, labelled);
        expect(shown).toEqual({ item: picture, side: 0, rect: standAt(picture, viewport, labelled) });
        // Nothing reaches the picture on show, nor the details written beside it.
        const taken =
          labelled && viewport.width >= 860
            ? { ...shown!.rect, width: shown!.rect.width + LABEL_WIDTH }
            : shown!.rect;
        for (const { side, rect } of around) {
          expect(overlap(rect, taken), `${index} side ${side}`).toBe(false);
        }
      }
    }
    // At the ends of the wall that side is bare.
    expect(hangAround(wall[0]!, wall, 0, viewport, false).map((h) => h.side)).toEqual([0, 1, 2]);
    expect(hangAround(wall[0]!, [], -1, viewport, false).map((h) => h.side)).toEqual([0]);
  });

  it.each([
    ['desktop', { width: 1440, height: 900 }, true],
    ['phone', { width: 390, height: 844 }, false],
  ])('gives the wall label a small corner of the picture, or the wall under it, on a %s screen', (screen, viewport, hover) => {
    const place = (width: number, height: number) => {
      const frame = standAt({ width, height }, viewport, false);
      return { frame, ...placeSign(frame, viewport, '15 / 16', hover) };
    };
    const photo = place(1200, 900);
    expect(photo.below).toBe(false);
    expect(photo.left).toBe(photo.frame.left);
    expect(photo.maxWidth).toBeLessThanOrEqual(photo.frame.width - 20);

    // A panorama keeps its title. On a phone it is too low to give up a corner and its label hangs under it.
    const panorama = place(2700, 300);
    expect(panorama.below).toBe(screen === 'phone');
    expect(panorama.left).toBe(panorama.frame.left);
    expect(panorama.maxWidth).toBeGreaterThan(0);
    expect(panorama.maxWidth).toBeLessThanOrEqual(panorama.frame.width);

    // A long screenshot is too narrow for the label: it hangs under it, without the title.
    const screenshot = place(540, 3240);
    expect(screenshot).toMatchObject({ below: true, left: screenshot.frame.left, maxWidth: null });

    // On a phone an even longer one moves its label left rather than into the picture peeking in on the right.
    const scroll = place(300, 6000);
    expect(scroll.below).toBe(true);
    expect(scroll.left < scroll.frame.left).toBe(screen === 'phone');
    expect(scroll.left).toBeGreaterThan(0);
  });

  it('gives a label that never rests at most a quarter of the picture on a large touch screen', () => {
    const viewport = { width: 1440, height: 900 };
    const place = (width: number, height: number, hover: boolean) => {
      const frame = standAt({ width, height }, viewport, false);
      return { frame, ...placeSign(frame, viewport, '15 / 16', hover) };
    };
    // The panorama stands 139px high: a 40px label is less than a third of it, but more than a quarter.
    expect(place(2700, 300, true).below).toBe(false);
    const panorama = place(2700, 300, false);
    expect(panorama.frame.height).toBeLessThan(4 * 40);
    expect(panorama.below).toBe(true);
    expect(place(1200, 900, false).below).toBe(false);
  });

  it('clamps zoom (1x-4x) and pan offsets, and knows what is on screen', () => {
    expect(clampZoom(0.2)).toBe(1);
    expect(clampZoom(2.5)).toBe(2.5);
    expect(clampZoom(9)).toBe(4);
    expect(clampZoom(Number.NaN)).toBe(1);

    expect(clampPan(120, -80, 600, 400, 1)).toEqual({ x: 0, y: 0 });
    expect(clampPan(500, -500, 600, 400, 2)).toEqual({ x: 300, y: -200 });

    expect(isRectWithinViewport({ left: 32, top: 96, width: 300, height: 200 }, 1440, 900)).toBe(
      true,
    );
    expect(isRectWithinViewport({ left: 32, top: -300, width: 300, height: 200 }, 1440, 900)).toBe(
      false,
    );
  });

  it('formats file sizes and sanitizes external source URLs safely', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(34406)).toBe('33.6 KB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.00 MB');

    expect(sanitizeExternalUrl('https://example.com/art?id=1')).toBe('https://example.com/art?id=1');
    expect(sanitizeExternalUrl('http://example.com/a')).toBe('http://example.com/a');
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeExternalUrl('data:text/html,hi')).toBeNull();
    expect(sanitizeExternalUrl('')).toBeNull();
  });

  it('fetches display image via CORS and writes PNG Blob to ClipboardItem without swallowing failures', async () => {
    const writtenItems: unknown[] = [];
    class FakeClipboardItem {
      readonly items: Record<string, Blob | Promise<Blob>>;
      constructor(items: Record<string, Blob | Promise<Blob>>) {
        this.items = items;
      }
    }

    vi.stubGlobal('ClipboardItem', FakeClipboardItem);
    vi.stubGlobal('navigator', {
      clipboard: {
        write: vi.fn(async (items: unknown[]) => {
          for (const item of items) {
            const record = (item as FakeClipboardItem).items;
            const entry = record['image/png'];
            if (entry instanceof Promise) {
              await entry;
            }
          }
          writtenItems.push(...items);
        }),
      },
    });

    const fakePng = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(fakePng, { status: 200 }));

    await copyImageUrlToClipboard('http://127.0.0.1:4190/_mock-s3/public/display/sample.png');
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:4190/_mock-s3/public/display/sample.png',
      { mode: 'cors', credentials: 'omit' },
    );
    expect(writtenItems).toHaveLength(1);

    // CORS/network rejection must surface explicit error message
    fetchSpy.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(
      copyImageUrlToClipboard('http://127.0.0.1:4190/_mock-s3/public/display/blocked.png'),
    ).rejects.toThrow('跨域获取图片失败');

    // HTTP error must surface status code
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(
      copyImageUrlToClipboard('http://127.0.0.1:4190/_mock-s3/public/display/forbidden.png'),
    ).rejects.toThrow('HTTP 403');
  });

  it('exposes zero private fields in public visitor UI', () => {
    const inspectorSrc = readFileSync(
      path.join(WEB_ROOT, 'src/components/LightboxInspector.tsx'),
      'utf8',
    );
    expect(inspectorSrc).not.toMatch(/\bmedia\.note\b/);
    expect(inspectorSrc).not.toMatch(/\bmedia\.ocrText\b/);
    expect(inspectorSrc).not.toMatch(/\bmedia\.agentSummary\b/);
    expect(inspectorSrc).not.toMatch(/\bmedia\.originalKey\b/);
  });
});
