import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { copyImageUrlToClipboard } from '../lib/clipboard';
import {
  clampPan,
  clampZoom,
  computeFlipDelta,
  computePullToDismissMetrics,
  formatFileSize,
  formatMimeLabel,
  isRectWithinViewport,
  sanitizeExternalUrl,
} from '../lib/lightbox-math';
import { LIGHTBOX_DISMISS_MIN_SCALE } from '../lib/motion';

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

  it('clamps zoom (1x-4x), pan offsets, and 1:1 pull-to-dismiss kinematics down to 0.82 scale', () => {
    expect(clampZoom(0.2)).toBe(1);
    expect(clampZoom(2.5)).toBe(2.5);
    expect(clampZoom(9)).toBe(4);
    expect(clampZoom(Number.NaN)).toBe(1);

    expect(clampPan(120, -80, 600, 400, 1)).toEqual({ x: 0, y: 0 });
    expect(clampPan(500, -500, 600, 400, 2)).toEqual({ x: 300, y: -200 });

    const rest = computePullToDismissMetrics(0);
    expect(rest.scale).toBe(1);
    expect(rest.backdropOpacity).toBe(1);
    expect(rest.shouldDismiss).toBe(false);

    const mid = computePullToDismissMetrics(130);
    expect(mid.scale).toBeGreaterThan(LIGHTBOX_DISMISS_MIN_SCALE);
    expect(mid.scale).toBeLessThan(1);
    expect(mid.shouldDismiss).toBe(true);

    const fullPull = computePullToDismissMetrics(400);
    expect(fullPull.scale).toBeCloseTo(LIGHTBOX_DISMISS_MIN_SCALE, 5);
    expect(fullPull.shouldDismiss).toBe(true);

    const fastFlick = computePullToDismissMetrics(60, 0.8);
    expect(fastFlick.shouldDismiss).toBe(true);

    expect(isRectWithinViewport({ left: 32, top: 96, width: 300, height: 200 }, 1440, 900)).toBe(
      true,
    );
    expect(isRectWithinViewport({ left: 32, top: -300, width: 300, height: 200 }, 1440, 900)).toBe(
      false,
    );
  });

  it('formats file sizes, mime labels, and sanitizes external source URLs safely', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(34406)).toBe('33.6 KB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.00 MB');

    expect(formatMimeLabel('image/jpeg')).toBe('JPG');
    expect(formatMimeLabel('image/webp')).toBe('WEBP');
    expect(formatMimeLabel('image/gif')).toBe('GIF');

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

  it('reserves T12 adminSlot in LightboxInspector and exposes zero private fields in public visitor UI', () => {
    const inspectorSrc = readFileSync(
      path.join(WEB_ROOT, 'src/components/LightboxInspector.tsx'),
      'utf8',
    );
    expect(inspectorSrc).toContain('adminSlot?: ReactNode');
    expect(inspectorSrc).toContain('data-testid="lightbox-admin-slot"');
    expect(inspectorSrc).not.toMatch(/\bmedia\.note\b/);
    expect(inspectorSrc).not.toMatch(/\bmedia\.ocrText\b/);
    expect(inspectorSrc).not.toMatch(/\bmedia\.agentSummary\b/);
    expect(inspectorSrc).not.toMatch(/\bmedia\.originalKey\b/);
  });
});
