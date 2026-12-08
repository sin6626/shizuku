import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';

import { MAX_UPLOAD_BYTES } from '@shizuku/shared';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';

import { createApiToken, type AuthEnv } from '../../auth/index.js';
import { collections, createDatabase, media, searchAdminMedia } from '../../db/index.js';
import { LocalS3MockAdapter, singleStorageRouter } from '../../storage/index.js';
import { UploadService, createUploadRoutes } from '../index.js';

const tempDirs: string[] = [];

function removeTempTree(dirPath: string): void {
  if (!existsSync(dirPath)) {
    return;
  }
  for (const entry of readdirSync(dirPath)) {
    const fullPath = path.join(dirPath, entry);
    if (statSync(fullPath).isDirectory()) {
      removeTempTree(fullPath);
    } else {
      unlinkSync(fullPath);
    }
  }
  rmdirSync(dirPath);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      removeTempTree(dir);
    }
  }
});

function sha256Hex(buffer: Uint8Array): string {
  return createHash('sha256').update(buffer).digest('hex');
}

async function makePng(width: number, height: number, r = 29, g = 78, b = 216): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 4, background: { r, g, b, alpha: 1 } },
  })
    .png()
    .toBuffer();
}

async function makeAnimatedGif(width = 160, height = 120): Promise<Buffer> {
  // Two vertically stacked frames joined into a 2-page animated GIF via libvips/cgif
  const rawPixels = Buffer.alloc(width * height * 2 * 4);
  for (let i = 0; i < width * height; i += 1) {
    rawPixels[i * 4] = 29;
    rawPixels[i * 4 + 1] = 78;
    rawPixels[i * 4 + 2] = 216;
    rawPixels[i * 4 + 3] = 255;
  }
  for (let i = width * height; i < width * height * 2; i += 1) {
    rawPixels[i * 4] = 245;
    rawPixels[i * 4 + 1] = 245;
    rawPixels[i * 4 + 2] = 247;
    rawPixels[i * 4 + 3] = 255;
  }
  return sharp(rawPixels, {
    raw: { width, height: height * 2, channels: 4, pageHeight: height },
  })
    .gif({ loop: 0, delay: [100, 100] })
    .toBuffer();
}

async function makePixelBombPng(width: number, height: number): Promise<Buffer> {
  // Take a valid 1x1 PNG and patch its IHDR width/height + CRC32 to declare a 400M-pixel bomb
  const basePng = Buffer.from(await makePng(1, 1));
  basePng.writeUInt32BE(width, 16);
  basePng.writeUInt32BE(height, 20);
  const ihdrTypeAndData = basePng.subarray(12, 29);
  basePng.writeUInt32BE(crc32(ihdrTypeAndData), 29);
  return basePng;
}

function createTestHarness(options: { readonly limitInputPixels?: number } = {}) {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), 'shizuku-upload-test-'));
  tempDirs.push(rootDir);

  let currentMs = 1_764_691_200_000;
  const now = () => currentMs;

  const dbHandle = createDatabase(':memory:');
  const storage = new LocalS3MockAdapter({
    rootDir,
    baseUrl: 'http://127.0.0.1:4190',
    signingSecret: 'upload-test-secret',
    now,
  });

  const sessionSecret = 'upload-session-secret-0123456789';
  const writeToken = createApiToken(
    dbHandle.sqlite,
    { name: 'Uploader', scopes: ['read', 'write'] },
    currentMs,
  );
  const readToken = createApiToken(
    dbHandle.sqlite,
    { name: 'Reader', scopes: ['read'] },
    currentMs,
  );

  const storageRouter = singleStorageRouter(storage);
  const uploadService = new UploadService({
    sqlite: dbHandle.sqlite,
    storage: storageRouter,
    limitInputPixels: options.limitInputPixels,
    now,
  });

  const app = new Hono<AuthEnv>();
  app.route('/', storage.createRoutes());
  app.route(
    '/',
    createUploadRoutes({
      sqlite: dbHandle.sqlite,
      storage: storageRouter,
      uploadService,
      auth: { sqlite: dbHandle.sqlite, sessionSecret, now },
      now,
    }),
  );

  return {
    app,
    dbHandle,
    storage,
    uploadService,
    writeAuthHeader: `Bearer ${writeToken.plainToken}`,
    readAuthHeader: `Bearer ${readToken.plainToken}`,
    advanceMs(delta: number) {
      currentMs += delta;
    },
    now,
  };
}

describe('Uploads pipeline: init, presigned PUT, complete, security guards, and V2 ingest stub', () => {
  it('completes static PNG upload end-to-end with 640w/1920w WebP, ThumbHash, dominantColor, and staging cleanup', async () => {
    const harness = createTestHarness();
    try {
      const pngBuffer = await makePng(2400, 1600, 29, 78, 216);
      const hash = sha256Hex(pngBuffer);

      // Auth guard checks
      expect((await harness.app.request('/api/v1/uploads/init', { method: 'POST' })).status).toBe(401);
      expect(
        (
          await harness.app.request('/api/v1/uploads/init', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: harness.readAuthHeader,
            },
            body: JSON.stringify({ sha256: hash, mimeType: 'image/png', sizeBytes: pngBuffer.byteLength }),
          })
        ).status,
      ).toBe(403);

      const initRes = await harness.app.request('/api/v1/uploads/init', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: harness.writeAuthHeader,
        },
        body: JSON.stringify({
          sha256: hash,
          mimeType: 'image/png',
          sizeBytes: pngBuffer.byteLength,
          title: '蓝白宽画幅测试图',
          tags: ['蓝白', '插画'],
          ocrText: '克莱因蓝画册',
        }),
      });
      expect(initRes.status).toBe(200);
      const initBody = (await initRes.json()) as {
        status: string;
        uploadId: string;
        putUrl: string;
        requiredHeaders: Record<string, string>;
      };
      expect(initBody.status).toBe('upload_required');

      // Direct presigned PUT to LocalS3Mock
      const putRes = await harness.app.request(initBody.putUrl, {
        method: 'PUT',
        headers: initBody.requiredHeaders,
        body: new Uint8Array(pngBuffer),
      });
      expect(putRes.status).toBe(200);

      // Complete upload
      const completeRes = await harness.app.request('/api/v1/uploads/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: harness.writeAuthHeader,
        },
        body: JSON.stringify({ uploadId: initBody.uploadId }),
      });
      expect(completeRes.status).toBe(201);
      const completeBody = (await completeRes.json()) as {
        media: {
          id: string;
          width: number;
          height: number;
          visibility: string;
          thumbhash: string;
          dominantColor: string;
          tags: string[];
        };
      };
      expect(completeBody.media.width).toBe(2400);
      expect(completeBody.media.height).toBe(1600);
      expect(completeBody.media.visibility).toBe('private');
      expect(completeBody.media.thumbhash.length).toBeGreaterThan(10);
      expect(completeBody.media.dominantColor).toMatch(/^#[0-9A-F]{6}$/);
      expect(completeBody.media.tags).toEqual(['插画', '蓝白']);

      // Verify derivatives in private bucket & zero leakage into public bucket
      const row = harness.dbHandle.db
        .select()
        .from(media)
        .where(eq(media.id, completeBody.media.id))
        .get();
      expect(row).toBeDefined();
      expect(row?.thumbKey).toMatch(/^thumbs\/\d{4}\/\d{2}\/.+_640\.webp$/);
      expect(row?.displayKey).toMatch(/^display\/\d{4}\/\d{2}\/.+_1920\.webp$/);
      expect(row?.originalKey).toMatch(/^originals\/\d{4}\/\d{2}\/.+\.png$/);

      const thumbBuf = await harness.storage.getObjectBuffer('private', row!.thumbKey);
      const displayBuf = await harness.storage.getObjectBuffer('private', row!.displayKey);
      const thumbMeta = await sharp(thumbBuf).metadata();
      const displayMeta = await sharp(displayBuf).metadata();
      expect(thumbMeta.format).toBe('webp');
      expect(thumbMeta.width).toBe(640);
      expect(displayMeta.format).toBe('webp');
      expect(displayMeta.width).toBe(1920);

      expect((await harness.storage.headObject('public', row!.thumbKey)).exists).toBe(false);
      expect((await harness.storage.headObject('public', row!.originalKey)).exists).toBe(false);

      // Staging object & upload session row are removed after commit
      expect((await harness.storage.headObject('private', `staging/${initBody.uploadId}`)).exists).toBe(false);
      const uploadCount = harness.dbHandle.sqlite
        .prepare<[], { readonly cnt: number }>('SELECT COUNT(*) AS cnt FROM uploads')
        .get();
      expect(uploadCount?.cnt).toBe(0);

      // FTS5 index was populated in the same transaction
      expect(searchAdminMedia(harness.dbHandle.sqlite, { q: '克莱因蓝' }).rows.map((r) => r.id)).toEqual([
        completeBody.media.id,
      ]);
    } finally {
      harness.dbHandle.close();
    }
  });

  it('keeps animated GIF intact in display/ while generating a single-frame static WebP thumb and never exposing originals/', async () => {
    const harness = createTestHarness();
    try {
      const gifBuffer = await makeAnimatedGif(180, 120);
      const gifInputMeta = await sharp(gifBuffer, { animated: true }).metadata();
      expect(gifInputMeta.pages).toBe(2);

      const hash = sha256Hex(gifBuffer);
      const initRes = await harness.app.request('/api/v1/uploads/init', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: harness.writeAuthHeader,
        },
        body: JSON.stringify({
          sha256: hash,
          mimeType: 'image/gif',
          sizeBytes: gifBuffer.byteLength,
          visibility: 'public',
        }),
      });
      const initBody = (await initRes.json()) as {
        uploadId: string;
        putUrl: string;
        requiredHeaders: Record<string, string>;
      };
      await harness.app.request(initBody.putUrl, {
        method: 'PUT',
        headers: initBody.requiredHeaders,
        body: new Uint8Array(gifBuffer),
      });

      const completeRes = await harness.app.request('/api/v1/uploads/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: harness.writeAuthHeader,
        },
        body: JSON.stringify({ uploadId: initBody.uploadId }),
      });
      expect(completeRes.status).toBe(201);
      const { media: uploaded } = (await completeRes.json()) as {
        media: { id: string; mediaType: string; width: number; height: number; publicSynced: boolean };
      };
      expect(uploaded.mediaType).toBe('gif');
      expect(uploaded.width).toBe(180);
      expect(uploaded.height).toBe(120);
      expect(uploaded.publicSynced).toBe(true);

      const row = harness.dbHandle.db.select().from(media).where(eq(media.id, uploaded.id)).get()!;
      expect(row.displayKey.startsWith('display/')).toBe(true);
      expect(row.displayKey.endsWith('.gif')).toBe(true);
      expect(row.originalKey.startsWith('originals/')).toBe(true);

      // Thumbnail is single-frame static WebP; display copy is exact animated GIF
      const thumbBuf = await harness.storage.getObjectBuffer('public', row.thumbKey);
      const displayBuf = await harness.storage.getObjectBuffer('public', row.displayKey);
      const thumbMeta = await sharp(thumbBuf, { animated: true }).metadata();
      const displayMeta = await sharp(displayBuf, { animated: true }).metadata();
      expect(thumbMeta.format).toBe('webp');
      expect(thumbMeta.pages ?? 1).toBe(1);
      expect(displayMeta.format).toBe('gif');
      expect(displayMeta.pages).toBe(2);
      expect(displayBuf.equals(gifBuffer)).toBe(true);

      // Original GIF must never exist in the public bucket
      expect((await harness.storage.headObject('public', row.originalKey)).exists).toBe(false);
    } finally {
      harness.dbHandle.close();
    }
  });

  it('auto-rotates EXIF Orientation=6 images, swaps stored dimensions, and strips private EXIF metadata', async () => {
    const harness = createTestHarness();
    try {
      const exifJpeg = await sharp({
        create: { width: 320, height: 180, channels: 3, background: { r: 20, g: 90, b: 200 } },
      })
        .jpeg({ quality: 90 })
        .withMetadata({ orientation: 6 })
        .withExifMerge({ IFD0: { Make: 'PrivateCameraCorp' } })
        .toBuffer();

      const rawMeta = await sharp(exifJpeg).metadata();
      expect(rawMeta.width).toBe(320);
      expect(rawMeta.height).toBe(180);
      expect(rawMeta.orientation).toBe(6);

      const hash = sha256Hex(exifJpeg);
      const initBody = (await (
        await harness.app.request('/api/v1/uploads/init', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: harness.writeAuthHeader,
          },
          body: JSON.stringify({
            sha256: hash,
            mimeType: 'image/jpeg',
            sizeBytes: exifJpeg.byteLength,
          }),
        })
      ).json()) as { uploadId: string; putUrl: string; requiredHeaders: Record<string, string> };

      await harness.app.request(initBody.putUrl, {
        method: 'PUT',
        headers: initBody.requiredHeaders,
        body: new Uint8Array(exifJpeg),
      });

      const completeRes = await harness.app.request('/api/v1/uploads/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: harness.writeAuthHeader,
        },
        body: JSON.stringify({ uploadId: initBody.uploadId }),
      });
      expect(completeRes.status).toBe(201);
      const { media: uploaded } = (await completeRes.json()) as {
        media: { id: string; width: number; height: number };
      };

      // Orientation=6 rotates 90 degrees CW -> dimensions swap from 320x180 to 180x320
      expect(uploaded.width).toBe(180);
      expect(uploaded.height).toBe(320);

      const row = harness.dbHandle.db.select().from(media).where(eq(media.id, uploaded.id)).get()!;
      const displayBuf = await harness.storage.getObjectBuffer('private', row.displayKey);
      const displayMeta = await sharp(displayBuf).metadata();
      expect(displayMeta.width).toBe(180);
      expect(displayMeta.height).toBe(320);
      expect(displayMeta.exif).toBeUndefined();
      expect(displayMeta.orientation).toBeUndefined();
    } finally {
      harness.dbHandle.close();
    }
  });

  it('blocks >25MB on init (413), >25MB stream abort on complete (413), forged sha256 (400), bad magic bytes (400), pixel bombs (422), and expired uploads (410)', async () => {
    const harness = createTestHarness();
    try {
      // 1. Over 25MB at /uploads/init returns 413 (not generic Zod 400)
      const overInitRes = await harness.app.request('/api/v1/uploads/init', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: harness.writeAuthHeader,
        },
        body: JSON.stringify({
          sha256: 'a'.repeat(64),
          mimeType: 'image/png',
          sizeBytes: MAX_UPLOAD_BYTES + 1,
        }),
      });
      expect(overInitRes.status).toBe(413);

      // 2. Bypass init with an oversized >25MB object placed directly in staging -> complete aborts with 413 and cleans staging
      const smallPng = await makePng(64, 64);
      const overBypassInit = (await (
        await harness.app.request('/api/v1/uploads/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
          body: JSON.stringify({
            sha256: sha256Hex(smallPng),
            mimeType: 'image/png',
            sizeBytes: smallPng.byteLength,
          }),
        })
      ).json()) as { uploadId: string };
      await harness.storage.putObject(
        'private',
        `staging/${overBypassInit.uploadId}`,
        Buffer.alloc(MAX_UPLOAD_BYTES + 1024),
        'image/png',
      );
      const overCompleteRes = await harness.app.request('/api/v1/uploads/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
        body: JSON.stringify({ uploadId: overBypassInit.uploadId }),
      });
      expect(overCompleteRes.status).toBe(413);
      expect(
        (await harness.storage.headObject('private', `staging/${overBypassInit.uploadId}`)).exists,
      ).toBe(false);

      // 3. Forged sha256 -> 400 SHA256_MISMATCH and staging cleaned
      const wrongHashInit = (await (
        await harness.app.request('/api/v1/uploads/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
          body: JSON.stringify({
            sha256: 'f'.repeat(64),
            mimeType: 'image/png',
            sizeBytes: smallPng.byteLength,
          }),
        })
      ).json()) as { uploadId: string; putUrl: string; requiredHeaders: Record<string, string> };
      await harness.app.request(wrongHashInit.putUrl, {
        method: 'PUT',
        headers: wrongHashInit.requiredHeaders,
        body: new Uint8Array(smallPng),
      });
      const mismatchRes = await harness.app.request('/api/v1/uploads/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
        body: JSON.stringify({ uploadId: wrongHashInit.uploadId }),
      });
      expect(mismatchRes.status).toBe(400);
      expect(((await mismatchRes.json()) as { error: { code: string } }).error.code).toBe(
        'SHA256_MISMATCH',
      );
      expect(
        (await harness.storage.headObject('private', `staging/${wrongHashInit.uploadId}`)).exists,
      ).toBe(false);

      // 4. Fake PNG (plain text payload) -> 400 UNSUPPORTED_MEDIA_TYPE and staging cleaned
      const fakePayload = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
      const fakeInit = (await (
        await harness.app.request('/api/v1/uploads/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
          body: JSON.stringify({
            sha256: sha256Hex(fakePayload),
            mimeType: 'image/png',
            sizeBytes: fakePayload.byteLength,
          }),
        })
      ).json()) as { uploadId: string; putUrl: string; requiredHeaders: Record<string, string> };
      await harness.app.request(fakeInit.putUrl, {
        method: 'PUT',
        headers: fakeInit.requiredHeaders,
        body: new Uint8Array(fakePayload),
      });
      const fakeRes = await harness.app.request('/api/v1/uploads/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
        body: JSON.stringify({ uploadId: fakeInit.uploadId }),
      });
      expect(fakeRes.status).toBe(400);
      expect(
        (await harness.storage.headObject('private', `staging/${fakeInit.uploadId}`)).exists,
      ).toBe(false);

      // 5. Pixel bomb (>100M pixels in PNG IHDR) -> 422 and staging cleaned
      const bombPng = await makePixelBombPng(20_000, 20_000);
      const bombInit = (await (
        await harness.app.request('/api/v1/uploads/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
          body: JSON.stringify({
            sha256: sha256Hex(bombPng),
            mimeType: 'image/png',
            sizeBytes: bombPng.byteLength,
          }),
        })
      ).json()) as { uploadId: string; putUrl: string; requiredHeaders: Record<string, string> };
      await harness.app.request(bombInit.putUrl, {
        method: 'PUT',
        headers: bombInit.requiredHeaders,
        body: new Uint8Array(bombPng),
      });
      const bombRes = await harness.app.request('/api/v1/uploads/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
        body: JSON.stringify({ uploadId: bombInit.uploadId }),
      });
      expect(bombRes.status).toBe(422);
      expect(
        ((await bombRes.json()) as { error: { details?: { reason?: string } } }).error.details
          ?.reason,
      ).toBe('PIXEL_LIMIT_EXCEEDED');
      expect(
        (await harness.storage.headObject('private', `staging/${bombInit.uploadId}`)).exists,
      ).toBe(false);

      // 5b. Real valid PNG exceeding a custom limitInputPixels cap is also blocked with 422
      const lowLimitHarness = createTestHarness({ limitInputPixels: 10_000 });
      try {
        const densePng = await makePng(200, 200);
        const denseInit = (await (
          await lowLimitHarness.app.request('/api/v1/uploads/init', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: lowLimitHarness.writeAuthHeader,
            },
            body: JSON.stringify({
              sha256: sha256Hex(densePng),
              mimeType: 'image/png',
              sizeBytes: densePng.byteLength,
            }),
          })
        ).json()) as { uploadId: string; putUrl: string; requiredHeaders: Record<string, string> };
        await lowLimitHarness.app.request(denseInit.putUrl, {
          method: 'PUT',
          headers: denseInit.requiredHeaders,
          body: new Uint8Array(densePng),
        });
        const denseRes = await lowLimitHarness.app.request('/api/v1/uploads/complete', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: lowLimitHarness.writeAuthHeader,
          },
          body: JSON.stringify({ uploadId: denseInit.uploadId }),
        });
        expect(denseRes.status).toBe(422);
        expect(
          (await lowLimitHarness.storage.headObject('private', `staging/${denseInit.uploadId}`))
            .exists,
        ).toBe(false);
      } finally {
        lowLimitHarness.dbHandle.close();
      }

      // 6. Expired upload session -> 410 UPLOAD_EXPIRED and staging cleaned
      const expInit = (await (
        await harness.app.request('/api/v1/uploads/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
          body: JSON.stringify({
            sha256: sha256Hex(smallPng),
            mimeType: 'image/png',
            sizeBytes: smallPng.byteLength,
          }),
        })
      ).json()) as { uploadId: string; putUrl: string; requiredHeaders: Record<string, string> };
      await harness.app.request(expInit.putUrl, {
        method: 'PUT',
        headers: expInit.requiredHeaders,
        body: new Uint8Array(smallPng),
      });
      harness.advanceMs(1000 * 1000);
      const expiredRes = await harness.app.request('/api/v1/uploads/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
        body: JSON.stringify({ uploadId: expInit.uploadId }),
      });
      expect(expiredRes.status).toBe(410);
      expect(
        (await harness.storage.headObject('private', `staging/${expInit.uploadId}`)).exists,
      ).toBe(false);

      // 7. V2 placeholder POST /api/v1/ingest/url returns 501
      const ingestRes = await harness.app.request('/api/v1/ingest/url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
        body: JSON.stringify({ url: 'https://example.com/post/1' }),
      });
      expect(ingestRes.status).toBe(501);
      expect(((await ingestRes.json()) as { error: { code: string } }).error.code).toBe(
        'INGEST_URL_NOT_IMPLEMENTED',
      );
    } finally {
      harness.dbHandle.close();
    }
  });

  it('deduplicates, restores from trash, converges concurrent duplicate completes cleanly, and enforces concurrency=1 serial queue', async () => {
    const harness = createTestHarness();
    try {
      const nowMs = harness.now();
      harness.dbHandle.db
        .insert(collections)
        .values({
          id: 'col_pub',
          slug: 'picks',
          name: 'Picks',
          visibility: 'public',
          createdAt: nowMs,
          updatedAt: nowMs,
        })
        .run();

      // Concurrent duplicate completes for two distinct uploadIds sharing the exact same sha256
      const dupImg = await makePng(120, 90, 10, 20, 30);
      const dupHash = sha256Hex(dupImg);

      const initA = (await (
        await harness.app.request('/api/v1/uploads/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
          body: JSON.stringify({
            sha256: dupHash,
            mimeType: 'image/png',
            sizeBytes: dupImg.byteLength,
            tags: ['tag-a'],
          }),
        })
      ).json()) as { uploadId: string; putUrl: string; requiredHeaders: Record<string, string> };

      const initB = (await (
        await harness.app.request('/api/v1/uploads/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
          body: JSON.stringify({
            sha256: dupHash,
            mimeType: 'image/png',
            sizeBytes: dupImg.byteLength,
            tags: ['tag-b'],
          }),
        })
      ).json()) as { uploadId: string; putUrl: string; requiredHeaders: Record<string, string> };

      await Promise.all([
        harness.app.request(initA.putUrl, {
          method: 'PUT',
          headers: initA.requiredHeaders,
          body: new Uint8Array(dupImg),
        }),
        harness.app.request(initB.putUrl, {
          method: 'PUT',
          headers: initB.requiredHeaders,
          body: new Uint8Array(dupImg),
        }),
      ]);

      const [resA, resB] = await Promise.all([
        harness.app.request('/api/v1/uploads/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
          body: JSON.stringify({ uploadId: initA.uploadId }),
        }),
        harness.app.request('/api/v1/uploads/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
          body: JSON.stringify({ uploadId: initB.uploadId }),
        }),
      ]);
      expect(resA.status).toBe(201);
      expect(resB.status).toBe(201);
      const bodyA = (await resA.json()) as { media: { id: string } };
      const bodyB = (await resB.json()) as { media: { id: string; tags: string[] } };
      expect(bodyA.media.id).toBe(bodyB.media.id);
      expect(bodyB.media.tags).toEqual(['tag-a', 'tag-b']);

      // Only 1 media row exists and private originals/ contains exactly 1 file (loser cleaned up)
      const mediaRows = harness.dbHandle.db.select().from(media).all();
      expect(mediaRows).toHaveLength(1);
      const origDir = path.join(harness.storage.rootDir, 'private', 'originals');
      const countFilesRecursive = (dir: string): number =>
        readdirSync(dir).reduce((acc, entry) => {
          const full = path.join(dir, entry);
          return acc + (statSync(full).isDirectory() ? countFilesRecursive(full) : 1);
        }, 0);
      expect(countFilesRecursive(origDir)).toBe(1);

      // Re-init existing non-deleted hash -> deduplicated + merges collection & metadata
      const dedupeRes = await harness.app.request('/api/v1/uploads/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
        body: JSON.stringify({
          sha256: dupHash,
          mimeType: 'image/png',
          sizeBytes: dupImg.byteLength,
          title: '合并后标题',
          collectionIds: ['col_pub'],
          tags: ['tag-c'],
        }),
      });
      expect(dedupeRes.status).toBe(200);
      const dedupeBody = (await dedupeRes.json()) as {
        status: string;
        media: { id: string; title: string; collectionIds: string[]; tags: string[]; publicSynced: boolean };
      };
      expect(dedupeBody.status).toBe('deduplicated');
      expect(dedupeBody.media.title).toBe('合并后标题');
      expect(dedupeBody.media.collectionIds).toEqual(['col_pub']);
      expect(dedupeBody.media.tags).toEqual(['tag-a', 'tag-b', 'tag-c']);
      expect(dedupeBody.media.publicSynced).toBe(true);

      // Soft delete -> re-init same sha256 -> restored automatically
      harness.dbHandle.db
        .update(media)
        .set({ deletedAt: nowMs + 5000 })
        .where(eq(media.id, bodyA.media.id))
        .run();

      const restoreRes = await harness.app.request('/api/v1/uploads/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
        body: JSON.stringify({
          sha256: dupHash,
          mimeType: 'image/png',
          sizeBytes: dupImg.byteLength,
          note: '复原后补上的备注',
        }),
      });
      expect(restoreRes.status).toBe(200);
      const restoreBody = (await restoreRes.json()) as {
        status: string;
        media: { id: string; deletedAt: number | null; note: string };
      };
      expect(restoreBody.status).toBe('restored');
      expect(restoreBody.media.id).toBe(bodyA.media.id);
      expect(restoreBody.media.deletedAt).toBeNull();
      expect(restoreBody.media.note).toBe('复原后补上的备注');

      // Run 4 concurrent distinct uploads and confirm strict concurrency=1 on SerialTaskQueue
      const distinctImgs = await Promise.all([
        makePng(80, 60, 100, 10, 10),
        makePng(80, 60, 10, 100, 10),
        makePng(80, 60, 10, 10, 100),
        makePng(80, 60, 100, 100, 10),
      ]);
      const initialized = await Promise.all(
        distinctImgs.map(async (buf) => {
          const r = (await (
            await harness.app.request('/api/v1/uploads/init', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
              body: JSON.stringify({
                sha256: sha256Hex(buf),
                mimeType: 'image/png',
                sizeBytes: buf.byteLength,
              }),
            })
          ).json()) as { uploadId: string; putUrl: string; requiredHeaders: Record<string, string> };
          await harness.app.request(r.putUrl, {
            method: 'PUT',
            headers: r.requiredHeaders,
            body: new Uint8Array(buf),
          });
          return r.uploadId;
        }),
      );

      const results = await Promise.all(
        initialized.map((uploadId) =>
          harness.app.request('/api/v1/uploads/complete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: harness.writeAuthHeader },
            body: JSON.stringify({ uploadId }),
          }),
        ),
      );
      expect(results.every((r) => r.status === 201)).toBe(true);
      expect(harness.uploadService.serialQueue.getStats().maxObservedConcurrency).toBe(1);
    } finally {
      harness.dbHandle.close();
    }
  });
});
