import type { AdminMediaDTO, PublicMediaDTO } from '@shizuku/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LibrarySheet } from '../components/LibrarySheet';
import {
  imgAfter,
  inMemory,
  needsImgReload,
  Plate,
  preloadViewerImage,
  type PreloadResult,
  type ShownImg,
} from '../components/ViewerPlate';

const RECORD: AdminMediaDTO = {
  id: 'm51',
  sha256: 'a'.repeat(64),
  mediaType: 'image',
  mimeType: 'image/webp',
  sizeBytes: 2_411_725,
  width: 2400,
  height: 1600,
  durationMs: null,
  thumbUrl: 'http://127.0.0.1:4190/_mock-s3/private/m51-thumb.webp',
  displayUrl: 'http://127.0.0.1:4190/_mock-s3/private/m51-display.webp',
  thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
  dominantColor: '#1D4ED8',
  title: '海边的蓝',
  note: '只给自己看的一句',
  sourceUrl: 'https://example.com/sea',
  sourceApp: 'web',
  ingestSource: 'upload',
  ocrText: '',
  ocrStatus: 'done',
  agentSummary: '',
  extMetadata: {},
  visibility: 'private',
  publicSynced: false,
  tags: ['sea', 'blue'],
  collectionIds: [],
  createdAt: Date.UTC(2026, 11, 19, 13, 40),
  updatedAt: Date.UTC(2026, 11, 19, 13, 40),
  deletedAt: null,
};

const PICTURE: PublicMediaDTO = {
  id: RECORD.id,
  mediaType: RECORD.mediaType,
  mimeType: RECORD.mimeType,
  sizeBytes: RECORD.sizeBytes,
  width: RECORD.width,
  height: RECORD.height,
  durationMs: null,
  thumbUrl: RECORD.thumbUrl,
  displayUrl: RECORD.displayUrl,
  thumbhash: RECORD.thumbhash,
  dominantColor: RECORD.dominantColor,
  title: RECORD.title,
  sourceUrl: RECORD.sourceUrl,
  tags: RECORD.tags,
  createdAt: RECORD.createdAt,
};

const sheet = (media: AdminMediaDTO | null) =>
  renderToStaticMarkup(
    <LibrarySheet
      media={media}
      picture={PICTURE}
      drop={51}
      wall={60}
      onUpdated={() => undefined}
      copyState="idle"
      onCopy={() => undefined}
      onTrash={() => undefined}
    />,
  );

const sections = (html: string) => [...html.matchAll(/data-section="(\d)"/g)].map((m) => Number(m[1]));
const field = (html: string, testId: string) =>
  new RegExp(`<textarea[^>]*data-testid="${testId}"[^>]*>([^<]*)</textarea>`).exec(html)?.[1] ?? null;
const placeholders = (html: string) => html.match(/class="sz-spec-wait"/g)?.length ?? 0;

describe("the owner's sheet in its first frame", () => {
  it('is whole from the library list alone: every section, who sees it, and what is written', () => {
    const html = sheet(RECORD);
    expect(sections(html)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(html).toMatch(/aria-pressed="true"[^>]*><span[^>]*>私密</);
    expect(field(html, 'admin-title-input')).toBe('海边的蓝');
    expect(field(html, 'admin-note-input')).toBe('只给自己看的一句');
    expect(field(html, 'admin-source-input')).toBe('https://example.com/sea');
    expect(html).toContain('sea');
    expect(html).toContain('2400 × 1600');
    expect(html).toContain('WEBP · 2.30 MB');
    expect(html).toContain('没有字');
    // Only the collections, asked for on their own, are still on their way
    expect(placeholders(html)).toBe(1);
    // The original's address comes with the viewer's own fetch; until then there is nothing to copy
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="lightbox-copy-image-btn"/);
  });

  it('copies the original once the viewer has its address', () => {
    const html = sheet({ ...RECORD, originalUrl: 'http://127.0.0.1:4190/_mock-s3/private/m51.webp' });
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-testid="lightbox-copy-image-btn"/);
  });

  it('keeps its sections and fills what the picture says while the owner record is still away', () => {
    const html = sheet(null);
    expect(sections(html)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(field(html, 'admin-title-input')).toBe('海边的蓝');
    expect(html).toContain('2400 × 1600');
    expect(html).toContain('2026.12.19');
    // What only the owner's record knows waits in quiet bars, never in fields someone could overwrite it from
    expect(field(html, 'admin-note-input')).toBeNull();
    expect(html).not.toContain('aria-pressed');
    expect(placeholders(html)).toBe(4);
  });
});

/** A browser's Image: complete at once for an address it holds in that way of asking, and every request kept. */
function stubImages(held: ReadonlySet<string>) {
  const asked: { src: string; crossOrigin: string | null }[] = [];
  vi.stubGlobal(
    'Image',
    class {
      crossOrigin: string | null = null;
      complete = false;
      naturalWidth = 0;
      set src(value: string) {
        asked.push({ src: value, crossOrigin: this.crossOrigin });
        const key = `${this.crossOrigin ?? 'plain'} ${value}`;
        this.complete = held.has(key);
        this.naturalWidth = this.complete ? 1920 : 0;
      }
    },
  );
  return asked;
}

const plate = (cors: 'anonymous' | undefined, side: -1 | 0 = 0) =>
  renderToStaticMarkup(
    <Plate item={PICTURE} rect={{ left: 0, top: 0, width: 600, height: 400 }} side={side} zoom={1} pull={0} crossOrigin={cors} />,
  );
const images = (html: string) => [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a picture in the viewer', () => {
  it('fetches no thumbnail under a display image the page already holds', () => {
    const asked = stubImages(new Set([`anonymous ${PICTURE.displayUrl}`]));
    const html = plate('anonymous');
    expect(html).toContain('data-display="sharp"');
    expect(html).toContain(PICTURE.displayUrl);
    expect(html).not.toContain(PICTURE.thumbUrl);
    // Asked the way the viewer asks: a public picture as a CORS request
    expect(asked).toEqual([{ src: PICTURE.displayUrl, crossOrigin: 'anonymous' }]);
  });

  it('shows the thumbnail under a display image still on its way, which waits unseen', () => {
    stubImages(new Set([`plain ${PICTURE.displayUrl}`]));
    const html = plate('anonymous');
    expect(html).toContain('data-display="waiting"');
    expect(html).toContain(PICTURE.thumbUrl);
    const display = images(html).find((img) => img.includes('data-testid="lightbox-display-image"'))!;
    expect(display).toContain('opacity:0');
  });

  it('never paints an image before it has loaded, so a broken one never shows its mark', () => {
    stubImages(new Set());
    for (const img of images(plate('anonymous'))) {
      expect(img).toContain('visibility:hidden');
      expect(img).toContain('crossorigin="anonymous"');
    }
    for (const img of images(plate(undefined, -1))) {
      expect(img).toContain('visibility:hidden');
      expect(img).not.toContain('crossorigin');
    }
  });

  it('asks again without CORS when the CORS request fails, and gives up only when that fails too', () => {
    const first = { cors: 'anonymous', state: 'loading' } as const;
    const plain = imgAfter(first, 'error');
    expect(plain).toEqual({ cors: undefined, state: 'loading' });
    expect(imgAfter(plain, 'load')).toEqual({ cors: undefined, state: 'loaded' });
    expect(imgAfter(plain, 'error')).toEqual({ cors: undefined, state: 'failed' });
    expect(imgAfter(first, 'load')).toEqual({ cors: 'anonymous', state: 'loaded' });
    // The library asks plainly from the start: one failure is the end
    expect(imgAfter({ cors: undefined, state: 'loading' }, 'error').state).toBe('failed');
  });

  it('checks the cache in the same way of asking', () => {
    stubImages(new Set([`plain ${PICTURE.displayUrl}`]));
    expect(inMemory(PICTURE.displayUrl, undefined)).toBe(true);
    expect(inMemory(PICTURE.displayUrl, 'anonymous')).toBe(false);
  });
});

interface ControlledImage {
  crossOrigin: string | null;
  decoding: string;
  src: string;
  complete: boolean;
  naturalWidth: number;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  decode: () => Promise<void>;
  triggerLoad: () => void;
  triggerError: () => void;
  resolveDecode: () => void;
}

function stubControlledImages(options: { readonly syncCompleteUrls?: ReadonlySet<string> } = {}) {
  const instances: ControlledImage[] = [];
  vi.stubGlobal(
    'Image',
    class {
      crossOrigin: string | null = null;
      decoding = '';
      complete = false;
      naturalWidth = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      private _resolveDecode: () => void = () => {};
      private _decodePromise: Promise<void>;

      constructor() {
        this._decodePromise = new Promise<void>((resolve) => {
          this._resolveDecode = resolve;
        });
        instances.push(this as unknown as ControlledImage);
      }

      get src(): string {
        return this._src;
      }

      set src(value: string) {
        this._src = value;
        if (options.syncCompleteUrls?.has(value)) {
          this.complete = true;
          this.naturalWidth = 1920;
        }
      }

      decode(): Promise<void> {
        return this._decodePromise;
      }

      triggerLoad(): void {
        this.complete = true;
        this.naturalWidth = 1920;
        this.onload?.();
      }

      triggerError(): void {
        this.onerror?.();
      }

      resolveDecode(): void {
        this._resolveDecode();
      }
    },
  );
  return instances;
}

describe('ViewerPlate zero-flash src swap guard', () => {
  it('detects real src or requested-CORS changes without looping after a CORS-to-plain fallback', () => {
    const fellBack: ShownImg = {
      src: 'https://media.example.test/a.webp',
      requestedCors: 'anonymous',
      cors: undefined,
      state: 'loaded',
    };
    expect(needsImgReload(fellBack, 'https://media.example.test/a.webp', 'anonymous')).toBe(false);
    expect(needsImgReload(fellBack, 'https://media.example.test/b.webp', 'anonymous')).toBe(true);
    expect(needsImgReload(fellBack, 'https://media.example.test/a.webp', undefined)).toBe(true);
  });

  it('keeps the committed image visible until off-screen load and decode both finish', async () => {
    const probes = stubControlledImages();
    const committed: PreloadResult[] = [];
    const onFailed = vi.fn();

    const cancel = preloadViewerImage(
      'https://private.example.test/m51-bucket2.webp',
      undefined,
      (res) => committed.push(res),
      onFailed,
    );

    expect(probes).toHaveLength(1);
    expect(probes[0]!.crossOrigin).toBeNull();
    expect(committed).toHaveLength(0);

    // Load fires, but decode has not resolved yet -> still keeps previous frame visible
    probes[0]!.triggerLoad();
    await Promise.resolve();
    expect(committed).toHaveLength(0);

    // Once decode finishes, swaps atomically to the new src
    probes[0]!.resolveDecode();
    await vi.waitFor(() => expect(committed).toHaveLength(1));
    expect(committed[0]).toEqual({
      src: 'https://private.example.test/m51-bucket2.webp',
      cors: undefined,
    });
    expect(onFailed).not.toHaveBeenCalled();
    cancel();
  });

  it('ignores stale in-flight preloads when src changes again before completion', async () => {
    const probes = stubControlledImages();
    const committed: PreloadResult[] = [];

    const cancelFirst = preloadViewerImage(
      'https://private.example.test/v2.webp',
      'anonymous',
      (res) => committed.push(res),
    );
    expect(probes).toHaveLength(1);

    // First image finishes network load and awaits decode, then a newer src cancels it
    probes[0]!.triggerLoad();
    cancelFirst();

    const cancelSecond = preloadViewerImage(
      'https://private.example.test/v3.webp',
      'anonymous',
      (res) => committed.push(res),
    );
    expect(probes).toHaveLength(2);

    // Stale first decode resolves late -> must be completely ignored
    probes[0]!.resolveDecode();
    await Promise.resolve();
    await Promise.resolve();
    expect(committed).toHaveLength(0);

    // Newer preload completes -> commits v3
    probes[1]!.triggerLoad();
    probes[1]!.resolveDecode();
    await vi.waitFor(() => expect(committed).toHaveLength(1));
    expect(committed[0]).toEqual({
      src: 'https://private.example.test/v3.webp',
      cors: 'anonymous',
    });
    cancelSecond();
  });

  it('falls back once to non-CORS when a preloaded CORS attempt errors, and preserves the prior frame on double failure', async () => {
    const probes = stubControlledImages();
    const committed: PreloadResult[] = [];
    const onFailed = vi.fn();

    const cancel = preloadViewerImage(
      'https://media.example.test/cors-refused.webp',
      'anonymous',
      (res) => committed.push(res),
      onFailed,
    );
    expect(probes).toHaveLength(1);
    expect(probes[0]!.crossOrigin).toBe('anonymous');

    // CORS attempt fails -> automatically retries once without CORS
    probes[0]!.triggerError();
    expect(probes).toHaveLength(2);
    expect(probes[1]!.crossOrigin).toBeNull();
    expect(committed).toHaveLength(0);
    expect(onFailed).not.toHaveBeenCalled();

    // Plain fallback succeeds -> commits with cors: undefined
    probes[1]!.triggerLoad();
    probes[1]!.resolveDecode();
    await vi.waitFor(() => expect(committed).toHaveLength(1));
    expect(committed[0]).toEqual({
      src: 'https://media.example.test/cors-refused.webp',
      cors: undefined,
    });
    cancel();

    // Double failure: CORS fails then plain fails -> reports failure, never commits a broken src
    const probes2 = stubControlledImages();
    const committed2: PreloadResult[] = [];
    const onFailed2 = vi.fn();
    preloadViewerImage(
      'https://media.example.test/broken.webp',
      'anonymous',
      (res) => committed2.push(res),
      onFailed2,
    );
    probes2[0]!.triggerError();
    expect(probes2).toHaveLength(2);
    probes2[1]!.triggerError();
    expect(committed2).toHaveLength(0);
    expect(onFailed2).toHaveBeenCalledTimes(1);
  });

  it('commits synchronously-complete cached probes once without double-firing when onload also runs', async () => {
    const url = 'https://media.example.test/cached.webp';
    const probes = stubControlledImages({ syncCompleteUrls: new Set([url]) });
    const committed: PreloadResult[] = [];

    const cancel = preloadViewerImage(url, 'anonymous', (res) => committed.push(res));
    expect(probes).toHaveLength(1);
    // Simulate browser firing onload even after complete was already true
    probes[0]!.triggerLoad();
    probes[0]!.resolveDecode();

    await vi.waitFor(() => expect(committed).toHaveLength(1));
    await Promise.resolve();
    expect(committed).toHaveLength(1);
    cancel();
  });
});
