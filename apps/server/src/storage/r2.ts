import { Readable } from 'node:stream';

import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { MAX_UPLOAD_BYTES, PRIVATE_CACHE_CONTROL } from '@shizuku/shared';

import { maskAccessKeyId } from './secret-box.js';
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

export interface R2StorageConfig {
  readonly endpoint: string;
  readonly region: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly privateBucket: string;
  readonly publicBucket: string;
  readonly publicBaseUrl: string;
  readonly forcePathStyle?: boolean;
  readonly maxAttempts?: S3ClientConfig['maxAttempts'];
  readonly requestHandler?: S3ClientConfig['requestHandler'];
  readonly client?: S3Client;
  readonly now?: () => number;
}

function encodeCopySource(bucket: string, key: string): string {
  const encodedKey = key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${encodeURIComponent(bucket)}/${encodedKey}`;
}

function isS3NotFoundError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const record = err as {
    readonly name?: unknown;
    readonly Code?: unknown;
    readonly $metadata?: { readonly httpStatusCode?: unknown };
  };
  const statusCode = record.$metadata?.httpStatusCode;
  if (statusCode === 404) {
    return true;
  }
  return record.name === 'NotFound' || record.name === 'NoSuchKey' || record.Code === 'NoSuchKey';
}

function toNodeReadable(body: unknown): Readable {
  if (body instanceof Readable) {
    return body;
  }
  if (
    typeof body === 'object' &&
    body !== null &&
    'transformToWebStream' in body &&
    typeof (body as { transformToWebStream: unknown }).transformToWebStream === 'function'
  ) {
    const webStream = (body as { transformToWebStream: () => ReadableStream<Uint8Array> }).transformToWebStream();
    return Readable.fromWeb(webStream as Parameters<typeof Readable.fromWeb>[0]);
  }
  throw new Error('Unexpected S3 response body type');
}

export interface R2StorageMetadata {
  readonly endpoint: string;
  readonly region: string;
  readonly forcePathStyle: boolean;
  readonly privateBucket: string;
  readonly publicBucket: string;
  readonly publicBaseUrl: string;
  readonly accessKeyIdMasked: string;
}

export class R2StorageAdapter implements StorageAdapter {
  private readonly client: S3Client;
  private readonly privateBucket: string;
  private readonly publicBucket: string;
  private readonly publicBaseUrl: string;
  private readonly metadata: R2StorageMetadata;
  private readonly now: () => number;

  constructor(config: R2StorageConfig) {
    const forcePathStyle = config.forcePathStyle ?? true;
    this.privateBucket = config.privateBucket;
    this.publicBucket = config.publicBucket;
    this.publicBaseUrl = config.publicBaseUrl;
    this.now = config.now ?? (() => Date.now());
    this.metadata = {
      endpoint: config.endpoint.replace(/\/+$/, ''),
      region: config.region,
      forcePathStyle,
      privateBucket: config.privateBucket,
      publicBucket: config.publicBucket,
      publicBaseUrl: config.publicBaseUrl.replace(/\/+$/, ''),
      accessKeyIdMasked: maskAccessKeyId(config.accessKeyId),
    };
    this.client =
      config.client ??
      new S3Client({
        region: config.region,
        endpoint: config.endpoint,
        forcePathStyle,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        ...(config.maxAttempts !== undefined ? { maxAttempts: config.maxAttempts } : {}),
        ...(config.requestHandler !== undefined ? { requestHandler: config.requestHandler } : {}),
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      });
  }

  getMetadata(): R2StorageMetadata {
    return this.metadata;
  }

  destroy(): void {
    this.client.destroy();
  }

  private resolveBucketName(bucket: StorageBucket): string {
    return bucket === 'private' ? this.privateBucket : this.publicBucket;
  }

  async createPresignedPutUrl(params: PresignPutParams): Promise<string> {
    const safeKey = validatePresignPutParams(params);
    const command = new PutObjectCommand({
      Bucket: this.privateBucket,
      Key: safeKey,
      ContentType: params.contentType,
      ContentLength: params.contentLength,
    });

    return getSignedUrl(this.client, command, {
      expiresIn: params.expiresInSeconds,
      signableHeaders: new Set(['content-length', 'content-type']),
      unhoistableHeaders: new Set(['content-length', 'content-type']),
    });
  }

  async createPresignedGetUrl(params: PresignGetParams): Promise<string> {
    const safeKey = assertSafeObjectKey(params.key);
    if (!Number.isInteger(params.expiresInSeconds) || params.expiresInSeconds <= 0) {
      throw new StoragePolicyError('expiresInSeconds must be a positive integer');
    }

    const window = resolvePresignGetWindow(
      this.now(),
      params.expiresInSeconds,
      params.stableBucket,
    );

    const command = new GetObjectCommand({
      Bucket: this.privateBucket,
      Key: safeKey,
      ResponseContentDisposition: params.downloadFilename
        ? buildContentDispositionHeader(params.downloadFilename)
        : undefined,
    });

    return getSignedUrl(this.client, command, {
      expiresIn: params.expiresInSeconds,
      signingDate: new Date(window.signingDateMs),
    });
  }

  async getObjectStream(bucket: StorageBucket, key: string): Promise<ObjectStreamResult> {
    const safeKey = assertSafeObjectKey(key);
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.resolveBucketName(bucket),
          Key: safeKey,
        }),
      );
      if (response.Body === undefined) {
        throw new StorageNotFoundError(bucket, safeKey);
      }
      return {
        stream: toNodeReadable(response.Body),
        contentLength: response.ContentLength,
        contentType: response.ContentType,
        cacheControl: response.CacheControl,
      };
    } catch (err) {
      if (isS3NotFoundError(err)) {
        throw new StorageNotFoundError(bucket, safeKey);
      }
      throw err;
    }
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
    const resolvedCacheControl =
      bucket === 'public'
        ? resolvePublicCacheControl(cacheControl)
        : (cacheControl ?? PRIVATE_CACHE_CONTROL);

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.resolveBucketName(bucket),
        Key: safeKey,
        Body: body,
        ContentType: contentType,
        ContentLength: body.byteLength,
        CacheControl: resolvedCacheControl,
      }),
    );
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

    const contentType = options.contentType ?? inferContentTypeFromKey(safeTargetKey);
    const cacheControl = resolvePublicCacheControl(options.cacheControl);

    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.publicBucket,
        Key: safeTargetKey,
        CopySource: encodeCopySource(this.privateBucket, safeSourceKey),
        MetadataDirective: 'REPLACE',
        ContentType: contentType,
        CacheControl: cacheControl,
      }),
    );
  }

  async deleteObject(bucket: StorageBucket, key: string): Promise<void> {
    const safeKey = assertSafeObjectKey(key);
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.resolveBucketName(bucket),
          Key: safeKey,
        }),
      );
    } catch (err) {
      if (isS3NotFoundError(err)) {
        return;
      }
      throw err;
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
    try {
      const response = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.resolveBucketName(bucket),
          Key: safeKey,
        }),
      );
      return {
        exists: true,
        contentLength: response.ContentLength,
        contentType: response.ContentType,
        cacheControl: response.CacheControl,
      };
    } catch (err) {
      if (isS3NotFoundError(err)) {
        return { exists: false };
      }
      throw err;
    }
  }

  getPublicUrl(key: string): string {
    return joinPublicBaseUrl(this.publicBaseUrl, key);
  }
}
