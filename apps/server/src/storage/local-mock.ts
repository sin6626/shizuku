import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createWriteStream, mkdirSync, type WriteStream } from 'node:fs';
import { copyFile, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';

import { MAX_UPLOAD_BYTES, PRIVATE_CACHE_CONTROL } from '@shizuku/shared';
import { Hono, type Context } from 'hono';

import { buildMockCorsHeaders } from './cors.js';
import {
  assertNotOriginalKeyForPublic,
  assertSafeObjectKey,
  buildContentDispositionHeader,
  destroyReadableSafely,
  inferContentTypeFromKey,
  joinPublicBaseUrl,
  readStreamWithByteLimit,
  resolvePresignGetWindow,
  resolvePublicCacheControl,
  StorageKeyError,
  StorageNotFoundError,
  StoragePayloadTooLargeError,
  StoragePolicyError,
  validatePresignPutParams,
  type CopyToPublicOptions,
  type HeadObjectResult,
  type ObjectStreamResult,
  type PresignGetParams,
  type PresignPutParams,
  type StorageAdapter,
  type StorageBucket,
} from './types.js';

export interface LocalS3MockConfig {
  readonly rootDir: string;
  readonly baseUrl: string;
  readonly signingSecret: string;
  readonly publicBaseUrl?: string;
  readonly allowedOrigins?: readonly string[];
  readonly now?: () => number;
}

const LOOPBACK_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/;

interface StoredObjectMeta {
  readonly contentType: string;
  readonly contentLength: number;
  readonly cacheControl: string;
}

interface OpenedObjectStream extends ObjectStreamResult {
  readonly closeHandle: () => Promise<void>;
}

function toUint8Array(chunk: unknown): Uint8Array {
  if (Buffer.isBuffer(chunk)) {
    return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  if (chunk instanceof Uint8Array) {
    return chunk;
  }
  if (typeof chunk === 'string') {
    return Buffer.from(chunk, 'utf8');
  }
  throw new TypeError(`Unexpected stream chunk type: ${typeof chunk}`);
}

function closeReadableAndHandle(
  stream: Readable,
  closeHandle: () => Promise<void>,
): Promise<void> {
  return new Promise<void>((resolve) => {
    if (stream.closed) {
      void closeHandle().finally(resolve);
      return;
    }
    stream.once('close', () => {
      void closeHandle().finally(resolve);
    });
    destroyReadableSafely(stream);
  });
}

function isErrnoNotFound(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { readonly code?: unknown }).code === 'ENOENT'
  );
}

function normalizeMimeHeader(value: string | undefined): string {
  if (!value) {
    return '';
  }
  const semi = value.indexOf(';');
  return (semi === -1 ? value : value.slice(0, semi)).trim().toLowerCase();
}

function waitForStreamDrain(writer: WriteStream): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onDrain = () => {
      writer.off('error', onError);
      resolve();
    };
    const onError = (err: Error) => {
      writer.off('drain', onDrain);
      reject(err);
    };
    writer.once('drain', onDrain);
    writer.once('error', onError);
  });
}

function closeStreamCleanly(writer: WriteStream): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onFinish = () => {
      writer.off('error', onError);
      resolve();
    };
    const onError = (err: Error) => {
      writer.off('finish', onFinish);
      reject(err);
    };
    writer.once('finish', onFinish);
    writer.once('error', onError);
    writer.end();
  });
}

async function abortAndRemoveTempFile(writer: WriteStream, tempPath: string): Promise<void> {
  await new Promise<void>((resolve) => {
    if (writer.closed) {
      resolve();
      return;
    }
    writer.once('close', () => resolve());
    writer.once('error', () => resolve());
    writer.destroy();
  });
  await unlink(tempPath).catch(() => undefined);
}

export class LocalS3MockAdapter implements StorageAdapter {
  readonly rootDir: string;
  private readonly baseUrl: string;
  private readonly publicBaseUrl: string;
  private readonly signingSecret: string;
  private readonly allowedOrigins?: readonly string[];
  private readonly now: () => number;

  constructor(config: LocalS3MockConfig) {
    this.rootDir = path.resolve(config.rootDir);
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.publicBaseUrl = (
      config.publicBaseUrl ?? `${this.baseUrl}/_mock-s3/public`
    ).replace(/\/+$/, '');
    this.signingSecret = config.signingSecret;
    this.allowedOrigins = config.allowedOrigins;
    this.now = config.now ?? (() => Date.now());

    mkdirSync(path.join(this.rootDir, 'private'), { recursive: true });
    mkdirSync(path.join(this.rootDir, 'public'), { recursive: true });
    mkdirSync(path.join(this.rootDir, '.meta', 'private'), { recursive: true });
    mkdirSync(path.join(this.rootDir, '.meta', 'public'), { recursive: true });
    mkdirSync(path.join(this.rootDir, '.tmp'), { recursive: true });
  }

  private resolveBucketFilePath(bucket: StorageBucket, key: string): string {
    const safeKey = assertSafeObjectKey(key);
    const bucketRoot = path.resolve(this.rootDir, bucket);
    const resolved = path.resolve(bucketRoot, safeKey);
    if (!resolved.startsWith(`${bucketRoot}${path.sep}`)) {
      throw new StorageKeyError(`Resolved path escapes bucket root: "${key}"`);
    }
    return resolved;
  }

  private resolveMetaFilePath(bucket: StorageBucket, key: string): string {
    const safeKey = assertSafeObjectKey(key);
    const metaRoot = path.resolve(this.rootDir, '.meta', bucket);
    const resolved = path.resolve(metaRoot, `${safeKey}.json`);
    if (!resolved.startsWith(`${metaRoot}${path.sep}`)) {
      throw new StorageKeyError(`Resolved metadata path escapes root: "${key}"`);
    }
    return resolved;
  }

  private signPayload(payload: string): string {
    return createHmac('sha256', this.signingSecret).update(payload).digest('base64url');
  }

  private verifySignature(expectedPayload: string, providedSig: string): boolean {
    if (providedSig.length === 0) {
      return false;
    }
    const expectedSig = this.signPayload(expectedPayload);
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    const providedBuf = Buffer.from(providedSig, 'utf8');
    if (expectedBuf.byteLength !== providedBuf.byteLength) {
      return false;
    }
    return timingSafeEqual(expectedBuf, providedBuf);
  }

  private buildPutSigningPayload(
    key: string,
    contentType: string,
    contentLength: number,
    expiresAtSec: number,
  ): string {
    return ['PUT', 'private', key, contentType.toLowerCase(), String(contentLength), String(expiresAtSec)].join(
      '\n',
    );
  }

  private buildGetSigningPayload(
    key: string,
    downloadFilename: string,
    expiresAtSec: number,
  ): string {
    return ['GET', 'private', key, downloadFilename, String(expiresAtSec)].join('\n');
  }

  private async writeMeta(bucket: StorageBucket, key: string, meta: StoredObjectMeta): Promise<void> {
    const metaPath = this.resolveMetaFilePath(bucket, key);
    await mkdir(path.dirname(metaPath), { recursive: true });
    await writeFile(metaPath, JSON.stringify(meta), 'utf8');
  }

  private async readMeta(bucket: StorageBucket, key: string): Promise<StoredObjectMeta | null> {
    const metaPath = this.resolveMetaFilePath(bucket, key);
    try {
      const raw = await readFile(metaPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredObjectMeta>;
      if (
        typeof parsed.contentType === 'string' &&
        typeof parsed.contentLength === 'number' &&
        typeof parsed.cacheControl === 'string'
      ) {
        return {
          contentType: parsed.contentType,
          contentLength: parsed.contentLength,
          cacheControl: parsed.cacheControl,
        };
      }
      return null;
    } catch (err) {
      if (isErrnoNotFound(err)) {
        return null;
      }
      throw err;
    }
  }

  async createPresignedPutUrl(params: PresignPutParams): Promise<string> {
    const safeKey = validatePresignPutParams(params);
    const expiresAtSec = Math.floor(this.now() / 1000) + params.expiresInSeconds;
    const payload = this.buildPutSigningPayload(
      safeKey,
      params.contentType,
      params.contentLength,
      expiresAtSec,
    );
    const sig = this.signPayload(payload);

    const encodedKey = safeKey
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');
    const query = new URLSearchParams({
      expires: String(expiresAtSec),
      contentLength: String(params.contentLength),
      contentType: params.contentType,
      sig,
    });
    return `${this.baseUrl}/_mock-s3/private/${encodedKey}?${query.toString()}`;
  }

  async createPresignedGetUrl(params: PresignGetParams): Promise<string> {
    const safeKey = assertSafeObjectKey(params.key);
    if (!Number.isInteger(params.expiresInSeconds) || params.expiresInSeconds <= 0) {
      throw new StoragePolicyError('expiresInSeconds must be a positive integer');
    }
    const { expiresAtSec } = resolvePresignGetWindow(
      this.now(),
      params.expiresInSeconds,
      params.stableBucket,
    );
    const download = params.downloadFilename ?? '';
    const payload = this.buildGetSigningPayload(safeKey, download, expiresAtSec);
    const sig = this.signPayload(payload);

    const encodedKey = safeKey
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/');
    const query = new URLSearchParams({
      expires: String(expiresAtSec),
      sig,
    });
    if (download.length > 0) {
      query.set('download', download);
    }
    return `${this.baseUrl}/_mock-s3/private/${encodedKey}?${query.toString()}`;
  }

  private async openObjectStream(
    bucket: StorageBucket,
    key: string,
  ): Promise<OpenedObjectStream> {
    const filePath = this.resolveBucketFilePath(bucket, key);
    let handle;
    try {
      handle = await open(filePath, 'r');
    } catch (err) {
      if (isErrnoNotFound(err)) {
        throw new StorageNotFoundError(bucket, key);
      }
      throw err;
    }

    try {
      const fileStat = await handle.stat();
      const meta = await this.readMeta(bucket, key);
      const stream = handle.createReadStream({ autoClose: true, emitClose: true });

      let closePromise: Promise<void> | undefined;
      const closeHandle = (): Promise<void> => {
        if (!closePromise) {
          closePromise = handle.close().catch(() => undefined);
        }
        return closePromise;
      };
      const triggerClose = (): void => {
        void closeHandle();
      };
      stream.once('close', triggerClose);
      stream.once('end', triggerClose);
      stream.once('error', triggerClose);

      return {
        stream,
        closeHandle,
        contentLength: meta?.contentLength ?? fileStat.size,
        contentType: meta?.contentType ?? inferContentTypeFromKey(key),
        cacheControl:
          meta?.cacheControl ??
          (bucket === 'public' ? resolvePublicCacheControl() : PRIVATE_CACHE_CONTROL),
      };
    } catch (err) {
      await handle.close().catch(() => undefined);
      throw err;
    }
  }

  async getObjectStream(bucket: StorageBucket, key: string): Promise<ObjectStreamResult> {
    const { stream, contentLength, contentType, cacheControl } = await this.openObjectStream(
      bucket,
      key,
    );
    return {
      stream,
      contentLength,
      contentType,
      cacheControl,
    };
  }

  async getObjectBuffer(
    bucket: StorageBucket,
    key: string,
    maxBytes = MAX_UPLOAD_BYTES,
  ): Promise<Buffer> {
    const { stream, contentLength } = await this.getObjectStream(bucket, key);
    if (contentLength !== undefined && contentLength > maxBytes) {
      destroyReadableSafely(stream);
      throw new StoragePayloadTooLargeError(maxBytes);
    }
    return readStreamWithByteLimit(stream, maxBytes);
  }

  async putObject(
    bucket: StorageBucket,
    key: string,
    body: Buffer | Uint8Array,
    contentType: string,
    cacheControl?: string,
  ): Promise<void> {
    const safeKey = assertSafeObjectKey(key);
    if (bucket === 'public') {
      assertNotOriginalKeyForPublic(safeKey);
    }
    const filePath = this.resolveBucketFilePath(bucket, safeKey);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, body);
    await this.writeMeta(bucket, safeKey, {
      contentType,
      contentLength: body.byteLength,
      cacheControl:
        bucket === 'public'
          ? resolvePublicCacheControl(cacheControl)
          : (cacheControl ?? PRIVATE_CACHE_CONTROL),
    });
  }

  async copyPrivateToPublic(
    sourceKey: string,
    targetKey: string,
    options: CopyToPublicOptions = {},
  ): Promise<void> {
    const safeSourceKey = assertSafeObjectKey(sourceKey);
    const safeTargetKey = assertSafeObjectKey(targetKey);
    assertNotOriginalKeyForPublic(safeSourceKey);
    assertNotOriginalKeyForPublic(safeTargetKey);

    const srcPath = this.resolveBucketFilePath('private', safeSourceKey);
    let srcStat;
    try {
      srcStat = await stat(srcPath);
    } catch (err) {
      if (isErrnoNotFound(err)) {
        throw new StorageNotFoundError('private', safeSourceKey);
      }
      throw err;
    }

    const srcMeta = await this.readMeta('private', safeSourceKey);
    const dstPath = this.resolveBucketFilePath('public', safeTargetKey);
    await mkdir(path.dirname(dstPath), { recursive: true });
    await copyFile(srcPath, dstPath);

    await this.writeMeta('public', safeTargetKey, {
      contentType: options.contentType ?? srcMeta?.contentType ?? inferContentTypeFromKey(safeTargetKey),
      contentLength: srcStat.size,
      cacheControl: resolvePublicCacheControl(options.cacheControl),
    });
  }

  async deleteObject(bucket: StorageBucket, key: string): Promise<void> {
    const safeKey = assertSafeObjectKey(key);
    const filePath = this.resolveBucketFilePath(bucket, safeKey);
    const metaPath = this.resolveMetaFilePath(bucket, safeKey);
    for (const target of [filePath, metaPath]) {
      try {
        await unlink(target);
      } catch (err) {
        if (!isErrnoNotFound(err)) {
          throw err;
        }
      }
    }
  }

  async deleteObjects(bucket: StorageBucket, keys: readonly string[]): Promise<void> {
    const uniqueKeys = Array.from(new Set(keys));
    for (const key of uniqueKeys) {
      await this.deleteObject(bucket, key);
    }
  }

  async headObject(bucket: StorageBucket, key: string): Promise<HeadObjectResult> {
    const safeKey = assertSafeObjectKey(key);
    const filePath = this.resolveBucketFilePath(bucket, safeKey);
    try {
      const fileStat = await stat(filePath);
      const meta = await this.readMeta(bucket, safeKey);
      return {
        exists: true,
        contentLength: meta?.contentLength ?? fileStat.size,
        contentType: meta?.contentType ?? inferContentTypeFromKey(safeKey),
        cacheControl:
          meta?.cacheControl ??
          (bucket === 'public' ? resolvePublicCacheControl() : PRIVATE_CACHE_CONTROL),
      };
    } catch (err) {
      if (isErrnoNotFound(err)) {
        return { exists: false };
      }
      throw err;
    }
  }

  getPublicUrl(key: string): string {
    return joinPublicBaseUrl(this.publicBaseUrl, key);
  }

  /**
   * Creates a Hono sub-app serving `/_mock-s3/:bucket/*` with HMAC signature validation,
   * 25MB streaming abort, dual-bucket isolation, bounded public caching, and full CORS headers.
   */
  createRoutes(): Hono {
    const app = new Hono();

    app.use('/_mock-s3/*', async (c, next) => {
      const origin = c.req.header('origin');
      // Development only: the site may run on any port of this machine, not just the two it usually has.
      const corsHeaders = buildMockCorsHeaders(
        origin,
        origin && LOOPBACK_ORIGIN.test(origin) ? [origin] : this.allowedOrigins,
      );
      for (const [headerName, headerValue] of Object.entries(corsHeaders)) {
        c.header(headerName, headerValue);
      }
      if (c.req.method === 'OPTIONS') {
        return c.body(null, 204);
      }
      await next();
    });

    app.put('/_mock-s3/:bucket/*', (c) => this.handlePutRequest(c));
    app.get('/_mock-s3/:bucket/*', (c) => this.handleReadRequest(c, false));
    app.on('HEAD', '/_mock-s3/:bucket/*', (c) => this.handleReadRequest(c, true));

    return app;
  }

  private extractBucketAndKey(c: Context): { bucket: StorageBucket; key: string } | Response {
    const rawBucket = c.req.param('bucket');
    if (rawBucket !== 'private' && rawBucket !== 'public') {
      return c.json({ error: { code: 'NOT_FOUND', message: 'Unknown storage bucket' } }, 404);
    }

    const prefix = `/_mock-s3/${rawBucket}/`;
    const reqPath = c.req.path;
    if (!reqPath.startsWith(prefix)) {
      return c.json({ error: { code: 'BAD_REQUEST', message: 'Invalid storage path' } }, 400);
    }

    const rawEncodedKey = reqPath.slice(prefix.length);
    let decodedKey: string;
    try {
      decodedKey = rawEncodedKey
        .split('/')
        .map((segment) => decodeURIComponent(segment))
        .join('/');
    } catch {
      return c.json({ error: { code: 'BAD_REQUEST', message: 'Malformed URL-encoded key' } }, 400);
    }

    try {
      return { bucket: rawBucket, key: assertSafeObjectKey(decodedKey) };
    } catch (err) {
      if (err instanceof StorageKeyError) {
        return c.json({ error: { code: 'BAD_REQUEST', message: err.message } }, 400);
      }
      throw err;
    }
  }

  private async handlePutRequest(c: Context): Promise<Response> {
    const extracted = this.extractBucketAndKey(c);
    if (extracted instanceof Response) {
      return extracted;
    }
    const { bucket, key } = extracted;
    if (bucket !== 'private') {
      return c.json(
        { error: { code: 'FORBIDDEN', message: 'Direct presigned PUT to public bucket is forbidden' } },
        403,
      );
    }

    const expiresRaw = c.req.query('expires') ?? '';
    const signedLengthRaw = c.req.query('contentLength') ?? '';
    const signedContentType = normalizeMimeHeader(c.req.query('contentType'));
    const sig = c.req.query('sig') ?? '';

    const expiresAtSec = Number(expiresRaw);
    const signedContentLength = Number(signedLengthRaw);
    if (
      !Number.isInteger(expiresAtSec) ||
      !Number.isInteger(signedContentLength) ||
      signedContentLength <= 0
    ) {
      return c.json({ error: { code: 'FORBIDDEN', message: 'Invalid presigned URL parameters' } }, 403);
    }

    const expectedPayload = this.buildPutSigningPayload(
      key,
      signedContentType,
      signedContentLength,
      expiresAtSec,
    );
    if (!this.verifySignature(expectedPayload, sig)) {
      return c.json({ error: { code: 'FORBIDDEN', message: 'Invalid presigned PUT signature' } }, 403);
    }

    if (Math.floor(this.now() / 1000) > expiresAtSec) {
      return c.json({ error: { code: 'FORBIDDEN', message: 'Presigned PUT URL has expired' } }, 403);
    }

    const requestContentType = normalizeMimeHeader(c.req.header('content-type'));
    if (requestContentType !== signedContentType) {
      return c.json(
        { error: { code: 'FORBIDDEN', message: 'Content-Type does not match presigned URL' } },
        403,
      );
    }

    const rawHeaderLength = c.req.header('content-length');
    if (rawHeaderLength !== undefined) {
      const headerLength = Number(rawHeaderLength);
      if (!Number.isInteger(headerLength) || headerLength < 0) {
        return c.json({ error: { code: 'BAD_REQUEST', message: 'Invalid Content-Length header' } }, 400);
      }
      if (headerLength > MAX_UPLOAD_BYTES) {
        return c.json(
          { error: { code: 'PAYLOAD_TOO_LARGE', message: 'Upload exceeds 25MB maximum limit' } },
          413,
        );
      }
      if (headerLength !== signedContentLength) {
        return c.json(
          { error: { code: 'FORBIDDEN', message: 'Content-Length does not match presigned URL' } },
          403,
        );
      }
    }

    if (signedContentLength > MAX_UPLOAD_BYTES) {
      return c.json(
        { error: { code: 'PAYLOAD_TOO_LARGE', message: 'Upload exceeds 25MB maximum limit' } },
        413,
      );
    }

    const tempPath = path.join(this.rootDir, '.tmp', `${randomUUID()}.part`);
    const targetPath = this.resolveBucketFilePath('private', key);
    await mkdir(path.dirname(targetPath), { recursive: true });

    const bodyStream = c.req.raw.body;
    if (bodyStream === null) {
      return c.json({ error: { code: 'BAD_REQUEST', message: 'Missing request body' } }, 400);
    }

    const writer = createWriteStream(tempPath);
    const reader = bodyStream.getReader();
    let receivedBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value === undefined) {
          continue;
        }
        receivedBytes += value.byteLength;
        if (receivedBytes > MAX_UPLOAD_BYTES) {
          await reader.cancel('Payload exceeded 25MB limit');
          await abortAndRemoveTempFile(writer, tempPath);
          return c.json(
            { error: { code: 'PAYLOAD_TOO_LARGE', message: 'Upload stream exceeded 25MB maximum limit' } },
            413,
          );
        }
        if (receivedBytes > signedContentLength) {
          await reader.cancel('Payload exceeded signed Content-Length');
          await abortAndRemoveTempFile(writer, tempPath);
          return c.json(
            { error: { code: 'FORBIDDEN', message: 'Uploaded byte count exceeds signed Content-Length' } },
            403,
          );
        }
        if (!writer.write(value)) {
          await waitForStreamDrain(writer);
        }
      }

      await closeStreamCleanly(writer);

      if (receivedBytes !== signedContentLength) {
        await unlink(tempPath).catch(() => undefined);
        return c.json(
          { error: { code: 'FORBIDDEN', message: 'Uploaded byte count does not match signed Content-Length' } },
          403,
        );
      }

      await rename(tempPath, targetPath);
      await this.writeMeta('private', key, {
        contentType: signedContentType,
        contentLength: receivedBytes,
        cacheControl: PRIVATE_CACHE_CONTROL,
      });

      return c.body(null, 200);
    } catch (err) {
      await abortAndRemoveTempFile(writer, tempPath);
      throw err;
    } finally {
      reader.releaseLock();
    }
  }

  private createResponseBodyStream(
    bucket: StorageBucket,
    key: string,
    signal: AbortSignal,
  ): ReadableStream<Uint8Array> {
    let activeStream: Readable | null = null;
    let activeCloseHandle: (() => Promise<void>) | null = null;
    let openingPromise: Promise<OpenedObjectStream> | null = null;
    let iterator: AsyncIterator<unknown> | null = null;
    let closed = false;
    let cleanupPromise: Promise<void> | null = null;

    const cleanup = (): Promise<void> => {
      closed = true;
      signal.removeEventListener('abort', onAbort);
      if (cleanupPromise) {
        return cleanupPromise;
      }
      cleanupPromise = (async () => {
        const pendingOpen = openingPromise;
        if (pendingOpen) {
          const opened = await pendingOpen.catch(() => null);
          if (opened && opened.stream !== activeStream) {
            await closeReadableAndHandle(opened.stream, opened.closeHandle);
          }
        }
        const streamToDestroy = activeStream;
        const closeHandle = activeCloseHandle;
        activeStream = null;
        activeCloseHandle = null;
        iterator = null;
        if (streamToDestroy && closeHandle) {
          await closeReadableAndHandle(streamToDestroy, closeHandle);
        } else if (closeHandle) {
          await closeHandle();
        }
      })();
      return cleanupPromise;
    };

    const onAbort = (): void => {
      void cleanup();
    };

    return new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          if (closed || signal.aborted) {
            await cleanup();
            try {
              controller.close();
            } catch {
              // Controller may already be closed/cancelled when client aborts concurrently.
            }
            return;
          }

          try {
            if (!iterator) {
              const pendingOpen = this.openObjectStream(bucket, key);
              openingPromise = pendingOpen;
              const opened = await pendingOpen;
              if (openingPromise === pendingOpen) {
                openingPromise = null;
              }
              if (closed || signal.aborted) {
                await closeReadableAndHandle(opened.stream, opened.closeHandle);
                await cleanup();
                try {
                  controller.close();
                } catch {
                  // Ignore already-closed controller on concurrent abort.
                }
                return;
              }
              activeStream = opened.stream;
              activeCloseHandle = opened.closeHandle;
              signal.addEventListener('abort', onAbort, { once: true });
              iterator = opened.stream[Symbol.asyncIterator]();
            }

            const next = await iterator.next();
            if (closed || signal.aborted) {
              await cleanup();
              return;
            }
            if (next.done) {
              await cleanup();
              controller.close();
              return;
            }
            controller.enqueue(toUint8Array(next.value));
          } catch (err) {
            const wasClosed = closed || signal.aborted;
            await cleanup();
            if (wasClosed) {
              return;
            }
            controller.error(err);
          }
        },
        cancel: async () => {
          await cleanup();
        },
      },
      { highWaterMark: 0 },
    );
  }

  private async handleReadRequest(c: Context, headOnly: boolean): Promise<Response> {
    // Touch request signal before any await so @hono/node-server attaches its AbortController
    // to outgoing socket close events and propagates early client disconnects.
    const { signal } = c.req.raw;
    const extracted = this.extractBucketAndKey(c);
    if (extracted instanceof Response) {
      return extracted;
    }
    const { bucket, key } = extracted;

    const downloadFilename = c.req.query('download') ?? '';

    if (bucket === 'private') {
      const expiresRaw = c.req.query('expires') ?? '';
      const sig = c.req.query('sig') ?? '';
      const expiresAtSec = Number(expiresRaw);
      if (!Number.isInteger(expiresAtSec)) {
        return c.json({ error: { code: 'FORBIDDEN', message: 'Missing presigned GET signature' } }, 403);
      }
      const expectedPayload = this.buildGetSigningPayload(key, downloadFilename, expiresAtSec);
      if (!this.verifySignature(expectedPayload, sig)) {
        return c.json({ error: { code: 'FORBIDDEN', message: 'Invalid presigned GET signature' } }, 403);
      }
      if (Math.floor(this.now() / 1000) > expiresAtSec) {
        return c.json({ error: { code: 'FORBIDDEN', message: 'Presigned GET URL has expired' } }, 403);
      }
    }

    const head = await this.headObject(bucket, key);
    if (!head.exists) {
      return c.json({ error: { code: 'NOT_FOUND', message: 'Object not found' } }, 404);
    }

    if (head.contentType) {
      c.header('Content-Type', head.contentType);
    }
    if (head.contentLength !== undefined) {
      c.header('Content-Length', String(head.contentLength));
    }
    const resolvedCacheControl =
      bucket === 'private'
        ? !head.cacheControl || /\bno-store\b/i.test(head.cacheControl)
          ? PRIVATE_CACHE_CONTROL
          : head.cacheControl
        : head.cacheControl;
    if (resolvedCacheControl) {
      c.header('Cache-Control', resolvedCacheControl);
    }
    if (bucket === 'private' && downloadFilename.length > 0) {
      c.header('Content-Disposition', buildContentDispositionHeader(downloadFilename));
    }

    if (headOnly || signal.aborted) {
      return c.body(null, 200);
    }

    const webStream = this.createResponseBodyStream(bucket, key, signal);
    return c.body(webStream, 200);
  }
}
