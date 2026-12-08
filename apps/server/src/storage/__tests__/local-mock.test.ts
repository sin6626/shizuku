import { existsSync, mkdtempSync, readdirSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';

import { serve } from '@hono/node-server';
import {
  MAX_UPLOAD_BYTES,
  PRESIGNED_GET_TTL_SECONDS,
  PRIVATE_CACHE_CONTROL,
  PUBLIC_CACHE_CONTROL,
} from '@shizuku/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { LocalS3MockAdapter, StorageKeyError, destroyReadableSafely } from '../index.js';

v8.setFlagsFromString('--expose_gc');

function forceGarbageCollection(): void {
  const gcCandidate: unknown = vm.runInNewContext('gc');
  if (typeof gcCandidate === 'function') {
    Reflect.apply(gcCandidate, undefined, []);
  }
}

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

describe('LocalS3MockAdapter HTTP routes, HMAC signatures, 25MB abort, and CORS', () => {
  it('supports presigned PUT/GET, rejects tampered/expired requests, and enforces private/public isolation', async () => {
    const rootDir = mkdtempSync(path.join(os.tmpdir(), 'shizuku-mock-s3-'));
    tempDirs.push(rootDir);

    let currentMs = 1_764_691_200_000;
    const adapter = new LocalS3MockAdapter({
      rootDir,
      baseUrl: 'http://127.0.0.1:4190',
      signingSecret: 'test-hmac-secret-key',
      allowedOrigins: ['http://127.0.0.1:4191'],
      now: () => currentMs,
    });
    const app = adapter.createRoutes();

    const payload = Buffer.from('webp-binary-content-1234567890');
    const putUrl = await adapter.createPresignedPutUrl({
      bucket: 'private',
      key: 'staging/up_01',
      contentType: 'image/webp',
      contentLength: payload.byteLength,
      expiresInSeconds: 60,
    });

    // OPTIONS preflight returns 204 with full CORS headers
    const preflightRes = await app.request(new URL(putUrl).pathname, {
      method: 'OPTIONS',
      headers: { Origin: 'http://127.0.0.1:4191' },
    });
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:4191');
    expect(preflightRes.headers.get('access-control-allow-methods')).toContain('PUT');
    expect(preflightRes.headers.get('access-control-allow-headers')).toContain('Content-Length');

    // Tampered signature must be rejected (403)
    const tamperedUrl = `${putUrl.slice(0, -3)}XYZ`;
    const tamperedRes = await app.request(tamperedUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/webp',
        'Content-Length': String(payload.byteLength),
      },
      body: payload,
    });
    expect(tamperedRes.status).toBe(403);

    // Mismatched Content-Type must be rejected (403)
    const wrongTypeRes = await app.request(putUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/png',
        'Content-Length': String(payload.byteLength),
      },
      body: payload,
    });
    expect(wrongTypeRes.status).toBe(403);

    // Valid presigned PUT succeeds and writes to private/ only
    const putRes = await app.request(putUrl, {
      method: 'PUT',
      headers: {
        Origin: 'http://127.0.0.1:4191',
        'Content-Type': 'image/webp',
        'Content-Length': String(payload.byteLength),
      },
      body: payload,
    });
    expect(putRes.status).toBe(200);
    expect(putRes.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:4191');
    expect(existsSync(path.join(rootDir, 'private', 'staging', 'up_01'))).toBe(true);
    expect(existsSync(path.join(rootDir, 'public', 'staging', 'up_01'))).toBe(false);

    // Unsigned private GET is rejected (403)
    const unsignedPrivateGet = await app.request('/_mock-s3/private/staging/up_01');
    expect(unsignedPrivateGet.status).toBe(403);

    // Signed private GET succeeds with Content-Disposition attachment
    const getUrl = await adapter.createPresignedGetUrl({
      bucket: 'private',
      key: 'staging/up_01',
      expiresInSeconds: 60,
      downloadFilename: 'my image.webp',
    });
    const privateGetRes = await app.request(getUrl);
    expect(privateGetRes.status).toBe(200);
    expect(Buffer.from(await privateGetRes.arrayBuffer())).toEqual(payload);
    expect(privateGetRes.headers.get('content-disposition')).toContain('attachment;');

    // Advancing clock beyond expiry invalidates both PUT and GET presigned URLs
    currentMs += 61_000;
    const expiredGetRes = await app.request(getUrl);
    expect(expiredGetRes.status).toBe(403);
    const expiredPutRes = await app.request(putUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/webp',
        'Content-Length': String(payload.byteLength),
      },
      body: payload,
    });
    expect(expiredPutRes.status).toBe(403);

    // copyPrivateToPublic publishes under public/ with bounded Cache-Control and CORS
    await adapter.copyPrivateToPublic('staging/up_01', 'thumbs/2026/12/m1_640.webp', {
      contentType: 'image/webp',
    });
    const publicGetRes = await app.request('/_mock-s3/public/thumbs/2026/12/m1_640.webp', {
      headers: { Origin: 'http://127.0.0.1:4191' },
    });
    expect(publicGetRes.status).toBe(200);
    expect(publicGetRes.headers.get('cache-control')).toBe(PUBLIC_CACHE_CONTROL);
    expect(publicGetRes.headers.get('content-type')).toBe('image/webp');
    expect(publicGetRes.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:4191');
    expect(Buffer.from(await publicGetRes.arrayBuffer())).toEqual(payload);

    // A dev server on any other port of this machine may read too; a site elsewhere may not.
    for (const [origin, allowed] of [
      ['http://127.0.0.1:5999', true],
      ['http://localhost:4193', true],
      ['http://localhost.example.com:4193', false],
      ['https://example.com', false],
    ] as const) {
      const res = await app.request('/_mock-s3/public/thumbs/2026/12/m1_640.webp', {
        headers: { Origin: origin },
      });
      expect(res.headers.get('access-control-allow-origin') === origin, origin).toBe(allowed);
    }

    // Path traversal is strictly rejected both in adapter API and HTTP route
    await expect(adapter.headObject('public', '../private/staging/up_01')).rejects.toThrow(
      StorageKeyError,
    );
    const traversalRes = await app.request('/_mock-s3/public/..%2Fprivate/staging/up_01');
    expect([400, 404]).toContain(traversalRes.status);
  });

  it('aborts streaming uploads immediately with 413 once received bytes exceed 25MB', async () => {
    const rootDir = mkdtempSync(path.join(os.tmpdir(), 'shizuku-mock-stream-'));
    tempDirs.push(rootDir);

    const adapter = new LocalS3MockAdapter({
      rootDir,
      baseUrl: 'http://127.0.0.1:4190',
      signingSecret: 'stream-abort-secret',
    });
    const app = adapter.createRoutes();

    // Sign a valid 25MB URL, then stream 26MB without Content-Length to test real stream abort.
    const putUrl = await adapter.createPresignedPutUrl({
      bucket: 'private',
      key: 'staging/oversized',
      contentType: 'image/png',
      contentLength: MAX_UPLOAD_BYTES,
      expiresInSeconds: 120,
    });

    const chunkSize = 1024 * 1024;
    const oneMbChunk = new Uint8Array(chunkSize);
    let chunksPushed = 0;
    let streamCancelled = false;

    const oversizedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (chunksPushed >= 30) {
          controller.close();
          return;
        }
        chunksPushed += 1;
        controller.enqueue(oneMbChunk);
      },
      cancel() {
        streamCancelled = true;
      },
    });

    const request = new Request(putUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/png',
      },
      body: oversizedStream,
      // Node fetch/Request requires duplex: 'half' for ReadableStream request bodies.
      duplex: 'half',
    } as RequestInit);

    const response = await app.request(request);
    expect(response.status).toBe(413);
    expect(streamCancelled).toBe(true);
    // Should abort right after crossing 25MB (26 chunks), not consume all 30 chunks.
    expect(chunksPushed).toBeLessThan(30);
    expect((await adapter.headObject('private', 'staging/oversized')).exists).toBe(false);
    expect(readdirSync(path.join(rootDir, '.tmp'))).toEqual([]);
  });

  it('produces zero uncaught exceptions across 50 rapid getObjectStream -> destroy -> delete cycles', async () => {
    const rootDir = mkdtempSync(path.join(os.tmpdir(), 'shizuku-mock-race-'));
    tempDirs.push(rootDir);

    const adapter = new LocalS3MockAdapter({
      rootDir,
      baseUrl: 'http://127.0.0.1:4190',
      signingSecret: 'race-regression-secret',
    });

    const uncaughtErrors: unknown[] = [];
    const unhandledRejections: unknown[] = [];
    const onUncaught = (err: unknown) => {
      uncaughtErrors.push(err);
    };
    const onUnhandled = (reason: unknown) => {
      unhandledRejections.push(reason);
    };

    process.on('uncaughtException', onUncaught);
    process.on('unhandledRejection', onUnhandled);

    try {
      const payload = Buffer.alloc(64 * 1024, 0x7a);

      for (let i = 0; i < 50; i += 1) {
        const key = `staging/race_${i}`;
        await adapter.putObject('private', key, payload, 'image/png');
        const { stream } = await adapter.getObjectStream('private', key);

        // Alternate raw stream.destroy() (tests pre-opened FileHandle directly) and destroyReadableSafely().
        if (i % 2 === 0) {
          stream.destroy();
        } else {
          destroyReadableSafely(stream);
        }

        // Immediately unlink the staging file right after destroying the stream.
        await adapter.deleteObject('private', key);
      }

      // Allow all libuv/stream close callbacks to flush before asserting.
      await new Promise<void>((resolve) => setTimeout(resolve, 100));

      expect(uncaughtErrors).toEqual([]);
      expect(unhandledRejections).toEqual([]);
      expect((await adapter.headObject('private', 'staging/race_0')).exists).toBe(false);
      expect((await adapter.headObject('private', 'staging/race_49')).exists).toBe(false);
    } finally {
      process.off('uncaughtException', onUncaught);
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('closes FileHandles cleanly without GC warnings when clients cancel response streams mid-read or disconnect early', async () => {
    const rootDir = mkdtempSync(path.join(os.tmpdir(), 'shizuku-mock-cancel-'));
    tempDirs.push(rootDir);

    const adapter = new LocalS3MockAdapter({
      rootDir,
      baseUrl: 'http://127.0.0.1:4190',
      signingSecret: 'cancel-regression-secret',
      allowedOrigins: ['http://127.0.0.1:4191'],
    });
    const app = adapter.createRoutes();

    const payload = Buffer.alloc(1024 * 1024);
    for (let i = 0; i < payload.byteLength; i += 4096) {
      payload[i] = (i / 4096) & 0xff;
    }
    const key = 'thumbs/2026/12/cancel_large.webp';
    await adapter.putObject('public', key, payload, 'image/webp');

    const fileHandleWarnings: string[] = [];
    const uncaughtErrors: unknown[] = [];
    const unhandledRejections: unknown[] = [];
    const onWarning = (warning: Error & { code?: string }) => {
      if (
        warning.code === 'DEP0137' ||
        warning.message.includes('FileHandle') ||
        warning.message.includes('Closing file descriptor')
      ) {
        fileHandleWarnings.push(`${warning.name}[${warning.code ?? ''}]: ${warning.message}`);
      }
    };
    const onUncaught = (err: unknown) => {
      uncaughtErrors.push(err);
    };
    const onUnhandled = (reason: unknown) => {
      unhandledRejections.push(reason);
    };

    process.on('warning', onWarning);
    process.on('uncaughtException', onUncaught);
    process.on('unhandledRejection', onUnhandled);

    const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
    try {
      await new Promise<void>((resolve) => {
        server.once('listening', () => resolve());
      });
      const address = server.address();
      if (address === null || typeof address === 'string') {
        throw new Error('Expected TCP address from local mock server');
      }

      // 1. Mid-stream cancel via Web ReadableStream reader (plus repeated cancel idempotency).
      for (let i = 0; i < 10; i += 1) {
        const res = await app.request(`/_mock-s3/public/${key}`, {
          headers: { Origin: 'http://127.0.0.1:4191' },
        });
        expect(res.status).toBe(200);
        expect(res.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:4191');
        expect(res.body).not.toBeNull();
        if (!res.body) {
          throw new Error('Expected readable response body');
        }

        const reader = res.body.getReader();
        const firstChunk = await reader.read();
        expect(firstChunk.done).toBe(false);
        expect(firstChunk.value?.byteLength ?? 0).toBeGreaterThan(0);
        expect(firstChunk.value?.byteLength ?? 0).toBeLessThan(payload.byteLength);

        await reader.cancel('client aborted mid-stream');
        await reader.cancel('duplicate cancel should stay idempotent');
        reader.releaseLock();
      }

      // 2. Rapid HTTP client disconnects before/during streaming (reproduces Node DEP0137 leak).
      const disconnectJobs: Promise<void>[] = [];
      for (let i = 0; i < 40; i += 1) {
        disconnectJobs.push(
          new Promise<void>((resolve) => {
            const socket = net.connect(address.port, '127.0.0.1', () => {
              socket.write(
                `GET /_mock-s3/public/${key} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`,
                () => {
                  if (i % 3 === 0) {
                    socket.destroy();
                    resolve();
                  } else if (i % 3 === 1) {
                    socket.once('data', () => {
                      socket.destroy();
                      resolve();
                    });
                  } else {
                    setTimeout(() => {
                      socket.destroy();
                      resolve();
                    }, i % 3);
                  }
                },
              );
            });
            socket.once('error', () => resolve());
            socket.once('close', () => resolve());
          }),
        );
      }
      await Promise.all(disconnectJobs);

      // 3. Complete read and CORS headers remain intact after cancellations.
      const fullRes = await app.request(`/_mock-s3/public/${key}`, {
        headers: { Origin: 'http://127.0.0.1:4191' },
      });
      expect(fullRes.status).toBe(200);
      expect(fullRes.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:4191');
      expect(fullRes.headers.get('content-length')).toBe(String(payload.byteLength));
      expect(Buffer.from(await fullRes.arrayBuffer())).toEqual(payload);

      await new Promise<void>((resolve) => setTimeout(resolve, 150));
      forceGarbageCollection();
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
      forceGarbageCollection();
      await new Promise<void>((resolve) => setTimeout(resolve, 50));

      expect(fileHandleWarnings).toEqual([]);
      expect(uncaughtErrors).toEqual([]);
      expect(unhandledRejections).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      process.off('warning', onWarning);
      process.off('uncaughtException', onUncaught);
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('aligns long-TTL private GET signatures to 30m buckets, keeps short-TTL probes exact, and returns private cacheable Cache-Control', async () => {
    const rootDir = mkdtempSync(path.join(os.tmpdir(), 'shizuku-mock-stable-'));
    tempDirs.push(rootDir);

    const bucketStart = Date.UTC(2026, 11, 8, 12, 0, 0);
    let currentMs = bucketStart + 3_000;

    const adapter = new LocalS3MockAdapter({
      rootDir,
      baseUrl: 'http://127.0.0.1:4190',
      signingSecret: 'stable-bucket-secret',
      now: () => currentMs,
    });
    const app = adapter.createRoutes();

    const payload = Buffer.from('private-thumb-bytes');
    await adapter.putObject('private', 'thumbs/2026/12/item_640.webp', payload, 'image/webp');
    // Simulate a legacy private object stored with no-store metadata
    await adapter.putObject(
      'private',
      'thumbs/2026/12/legacy_640.webp',
      payload,
      'image/webp',
      'private, no-store',
    );

    const url1 = await adapter.createPresignedGetUrl({
      bucket: 'private',
      key: 'thumbs/2026/12/item_640.webp',
      expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
      stableBucket: true,
    });

    currentMs = bucketStart + 8_000;
    const url2 = await adapter.createPresignedGetUrl({
      bucket: 'private',
      key: 'thumbs/2026/12/item_640.webp',
      expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
      stableBucket: true,
    });

    currentMs = bucketStart + 29 * 60_000;
    const urlNearEnd = await adapter.createPresignedGetUrl({
      bucket: 'private',
      key: 'thumbs/2026/12/item_640.webp',
      expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
      stableBucket: true,
    });

    expect(url2).toBe(url1);
    expect(urlNearEnd).toBe(url1);

    const res = await app.request(url1);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(PRIVATE_CACHE_CONTROL);
    expect(res.headers.get('cache-control')).toBe('private, max-age=1800');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(payload);

    // Even legacy no-store private object metadata is served with cacheable private Cache-Control
    const legacyUrl = await adapter.createPresignedGetUrl({
      bucket: 'private',
      key: 'thumbs/2026/12/legacy_640.webp',
      expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
      stableBucket: true,
    });
    const legacyRes = await app.request(legacyUrl);
    expect(legacyRes.status).toBe(200);
    expect(legacyRes.headers.get('cache-control')).toBe('private, max-age=1800');

    // Short-TTL (60s) near bucket end (+29m) stays valid right now and expires after 61s
    const shortUrl = await adapter.createPresignedGetUrl({
      bucket: 'private',
      key: 'thumbs/2026/12/item_640.webp',
      expiresInSeconds: 60,
      stableBucket: true,
    });
    expect((await app.request(shortUrl)).status).toBe(200);
    currentMs += 61_000;
    expect((await app.request(shortUrl)).status).toBe(403);
    // Meanwhile the bucketed 2h URL is still valid (~90m left)
    expect((await app.request(url1)).status).toBe(200);
  });
});
