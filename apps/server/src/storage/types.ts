import type { Readable } from 'node:stream';

import {
  ALLOWED_IMAGE_MIME_TYPE_SET,
  MAX_UPLOAD_BYTES,
  PUBLIC_CACHE_CONTROL,
} from '@shizuku/shared';

export type StorageBucket = 'private' | 'public';

export interface PresignPutParams {
  readonly bucket: 'private';
  readonly key: string;
  readonly contentType: string;
  readonly contentLength: number;
  readonly expiresInSeconds: number;
}

export interface PresignGetParams {
  readonly bucket: 'private';
  readonly key: string;
  readonly expiresInSeconds: number;
  readonly downloadFilename?: string;
}

export interface ObjectStreamResult {
  readonly stream: Readable;
  readonly contentLength?: number;
  readonly contentType?: string;
  readonly cacheControl?: string;
}

export interface HeadObjectResult {
  readonly exists: boolean;
  readonly contentLength?: number;
  readonly contentType?: string;
  readonly cacheControl?: string;
}

export interface CopyToPublicOptions {
  readonly contentType?: string;
  readonly cacheControl?: string;
}

export interface StorageAdapter {
  createPresignedPutUrl(params: PresignPutParams): Promise<string>;
  createPresignedGetUrl(params: PresignGetParams): Promise<string>;
  getObjectStream(bucket: StorageBucket, key: string): Promise<ObjectStreamResult>;
  getObjectBuffer(bucket: StorageBucket, key: string, maxBytes?: number): Promise<Buffer>;
  putObject(
    bucket: StorageBucket,
    key: string,
    body: Buffer | Uint8Array,
    contentType: string,
    cacheControl?: string,
  ): Promise<void>;
  copyPrivateToPublic(
    sourceKey: string,
    targetKey: string,
    options?: CopyToPublicOptions,
  ): Promise<void>;
  deleteObject(bucket: StorageBucket, key: string): Promise<void>;
  deleteObjects(bucket: StorageBucket, keys: readonly string[]): Promise<void>;
  headObject(bucket: StorageBucket, key: string): Promise<HeadObjectResult>;
  getPublicUrl(key: string): string;
}

export class StorageKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageKeyError';
  }
}

export class StoragePayloadTooLargeError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes = MAX_UPLOAD_BYTES, message = `Object exceeds maximum size of ${maxBytes} bytes`) {
    super(message);
    this.name = 'StoragePayloadTooLargeError';
    this.maxBytes = maxBytes;
  }
}

export class StorageNotFoundError extends Error {
  constructor(bucket: StorageBucket, key: string) {
    super(`Object not found: ${bucket}/${key}`);
    this.name = 'StorageNotFoundError';
  }
}

export class StoragePolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoragePolicyError';
  }
}

export function assertSafeObjectKey(key: string): string {
  if (key.length === 0 || key.length > 512) {
    throw new StorageKeyError('Object key must be between 1 and 512 characters');
  }
  if (/[\p{Cc}\\]/u.test(key) || key.startsWith('/') || key.endsWith('/')) {
    throw new StorageKeyError(`Invalid object key: "${key}"`);
  }
  const segments = key.split('/');
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') {
      throw new StorageKeyError(`Unsafe path segment in object key: "${key}"`);
    }
  }
  return key;
}

export function assertNotOriginalKeyForPublic(key: string): void {
  const safeKey = assertSafeObjectKey(key);
  if (safeKey.startsWith('originals/')) {
    throw new StoragePolicyError(`Original object "${safeKey}" must never enter the public bucket`);
  }
}

export function validatePresignPutParams(params: PresignPutParams): string {
  const safeKey = assertSafeObjectKey(params.key);
  if (!Number.isInteger(params.contentLength) || params.contentLength <= 0) {
    throw new StoragePolicyError('contentLength must be a positive integer');
  }
  if (params.contentLength > MAX_UPLOAD_BYTES) {
    throw new StoragePayloadTooLargeError(MAX_UPLOAD_BYTES);
  }
  if (!ALLOWED_IMAGE_MIME_TYPE_SET.has(params.contentType)) {
    throw new StoragePolicyError(`Disallowed upload contentType: ${params.contentType}`);
  }
  if (!Number.isInteger(params.expiresInSeconds) || params.expiresInSeconds <= 0) {
    throw new StoragePolicyError('expiresInSeconds must be a positive integer');
  }
  return safeKey;
}

export function inferContentTypeFromKey(key: string): string {
  const lower = key.toLowerCase();
  if (lower.endsWith('.webp')) {
    return 'image/webp';
  }
  if (lower.endsWith('.gif')) {
    return 'image/gif';
  }
  if (lower.endsWith('.png')) {
    return 'image/png';
  }
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  return 'application/octet-stream';
}

export function resolvePublicCacheControl(cacheControl?: string): string {
  return cacheControl ?? PUBLIC_CACHE_CONTROL;
}

export function buildContentDispositionHeader(downloadFilename: string): string {
  const cleaned = downloadFilename
    .replace(/[\p{Cc}"/\\]/gu, '_')
    .trim()
    .slice(0, 180);
  const safeName = cleaned.length > 0 ? cleaned : 'download';
  const asciiFallback = safeName.replace(/[^\x20-\x7E]/g, '_') || 'download';
  const encodedUtf8 = encodeURIComponent(safeName);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

export function destroyReadableSafely(stream: Readable): void {
  if (stream.listenerCount('error') === 0) {
    stream.on('error', () => undefined);
  }
  if (!stream.destroyed) {
    stream.destroy();
  }
}

export async function readStreamWithByteLimit(
  stream: Readable,
  maxBytes: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;

  try {
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      total += buf.byteLength;
      if (total > maxBytes) {
        destroyReadableSafely(stream);
        throw new StoragePayloadTooLargeError(maxBytes);
      }
      chunks.push(buf);
    }
  } catch (err) {
    destroyReadableSafely(stream);
    throw err;
  }

  return Buffer.concat(chunks, total);
}

export function joinPublicBaseUrl(baseUrl: string, key: string): string {
  const safeKey = assertSafeObjectKey(key);
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const encodedKey = safeKey
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${normalizedBase}/${encodedKey}`;
}
