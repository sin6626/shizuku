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
  roomFor,
  sanitizeExternalUrl,
  SHEET_WIDTH,
  standOnTable,
  tableFor,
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
    ['desktop', { width: 1440, height: 900 }],
    ['2K', { width: 2560, height: 1300 }],
    ['tablet', { width: 760, height: 1024 }],
    ['phone', { width: 390, height: 844 }],
  ])('stands every picture whole on the library light table of a %s screen, clear of the sheet', (_, viewport) => {
    const table = tableFor(viewport);
    for (const picture of [
      { width: 1200, height: 1500 },
      { width: 1500, height: 1000 },
      { width: 440, height: 1024 },
      { width: 3000, height: 600 },
    ]) {
      const rect = standOnTable(picture, viewport);
      expect(rect.left + rect.width / 2).toBeCloseTo(table.width / 2, 5);
      expect(rect.top + rect.height / 2).toBeCloseTo((table.top + table.bottom) / 2, 5);
      expect(rect.width / rect.height).toBeCloseTo(picture.width / picture.height, 5);
      expect(rect.left).toBeGreaterThan(0);
      expect(rect.top).toBeGreaterThan(table.top);
      expect(rect.top + rect.height).toBeLessThan(table.bottom);
      expect(rect.left + rect.width).toBeLessThan(viewport.width >= 860 ? viewport.width - SHEET_WIDTH : viewport.width);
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
    const stand = (p: { width: number; height: number }) => roomFor(p, viewport).frame;
    const overlap = (a: RectBox, b: RectBox) =>
      a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
    const bySide = new Map(hangAround(wall[2]!, wall, 2, viewport, stand).map((h) => [h.side, h.rect]));
    // Only the nearest picture on each side is on screen, and only `peek` of it.
    expect(bySide.get(-1)!.left + bySide.get(-1)!.width).toBeCloseTo(peek, 5);
    expect(bySide.get(1)!.left).toBeCloseTo(viewport.width - peek, 5);
    expect(bySide.get(-2)!.left + bySide.get(-2)!.width).toBeLessThan(0);
    expect(bySide.get(2)!.left).toBeGreaterThan(viewport.width);
    for (const [index, picture] of wall.entries()) {
      const [shown, ...around] = hangAround(picture, wall, index, viewport, stand);
      expect(shown).toEqual({ item: picture, side: 0, rect: stand(picture) });
      // Nothing reaches the picture on show, nor the words kept beside or under it.
      const { words } = roomFor(picture, viewport);
      for (const { side, rect } of around) {
        expect(overlap(rect, shown!.rect), `${index} side ${side}`).toBe(false);
        expect(overlap(rect, words), `${index} side ${side} words`).toBe(false);
      }
    }
    // At the ends of the wall that side is bare.
    expect(hangAround(wall[0]!, wall, 0, viewport, stand).map((h) => h.side)).toEqual([0, 1, 2]);
    expect(hangAround(wall[0]!, [], -1, viewport, stand).map((h) => h.side)).toEqual([0]);
  });

  it('keeps the library\'s neighbours off the light table: past its left edge or under the sheet', () => {
    const viewport = { width: 1440, height: 900 };
    const table = tableFor(viewport);
    const wall = [
      { width: 1200, height: 1500 },
      { width: 3000, height: 600 },
      { width: 440, height: 1024 },
    ];
    const bySide = new Map(
      hangAround(wall[1]!, wall, 1, { width: table.width, height: viewport.height }, (p) => standOnTable(p, viewport), {
        peek: 0,
        room: 48,
      }).map((h) => [h.side, h.rect]),
    );
    expect(bySide.get(-1)!.left + bySide.get(-1)!.width).toBeLessThanOrEqual(0);
    expect(bySide.get(1)!.left).toBeGreaterThanOrEqual(table.width);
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
    const wordsSrc = readFileSync(path.join(WEB_ROOT, 'src/components/ViewerWords.tsx'), 'utf8');
    expect(wordsSrc).not.toMatch(/\bmedia\.note\b/);
    expect(wordsSrc).not.toMatch(/\bmedia\.ocrText\b/);
    expect(wordsSrc).not.toMatch(/\bmedia\.agentSummary\b/);
    expect(wordsSrc).not.toMatch(/\bmedia\.originalKey\b/);
  });
});

describe('the public viewer keeps a room for the words', () => {
  const overlaps = (a: RectLike, b: RectLike) =>
    a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
  type RectLike = { left: number; top: number; width: number; height: number };

  it.each([
    [{ width: 1440, height: 900 }, { width: 1200, height: 1600 }, true],
    [{ width: 1440, height: 900 }, { width: 1920, height: 1287 }, false],
    [{ width: 1440, height: 900 }, { width: 6000, height: 800 }, false],
    [{ width: 1440, height: 900 }, { width: 600, height: 6000 }, true],
    [{ width: 390, height: 844 }, { width: 1200, height: 1600 }, false],
    [{ width: 390, height: 844 }, { width: 1920, height: 1080 }, false],
  ])('in %o, a %o picture stands whole, on screen, clear of its words (beside: %s)', (viewport, picture, beside) => {
    const { frame, words } = roomFor(picture, viewport);
    expect(words.beside).toBe(beside);
    expect(overlaps(frame, words)).toBe(false);
    for (const box of [frame, words]) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.top).toBeGreaterThanOrEqual(0);
      expect(box.left + box.width).toBeLessThanOrEqual(viewport.width);
      expect(box.top + box.height).toBeLessThanOrEqual(viewport.height);
    }
    expect(frame.width / frame.height).toBeCloseTo(picture.width / picture.height, 5);
  });
});
