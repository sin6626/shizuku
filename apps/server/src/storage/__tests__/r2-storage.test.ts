import { CopyObjectCommand, DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { MAX_UPLOAD_BYTES, PRESIGNED_GET_TTL_SECONDS, PUBLIC_CACHE_CONTROL } from '@shizuku/shared';
import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error ESM script without .d.ts declarations
import { startFakeS3Server } from '../../../../../scripts/fake-s3.mjs';
import {
  R2StorageAdapter,
  StoragePayloadTooLargeError,
  StoragePolicyError,
  buildR2CorsPolicies,
  resolvePresignGetWindow,
  validateR2CorsConfig,
} from '../index.js';

function createTestR2Client() {
  return new S3Client({
    region: 'auto',
    endpoint: 'https://test-account.r2.cloudflarestorage.com',
    forcePathStyle: true,
    credentials: {
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key',
    },
  });
}

describe('R2StorageAdapter presigning, bounded public copy, and CORS contracts', () => {
  it('signs content-length and content-type on default S3Client without auto-injected x-amz-checksum params', async () => {
    // Use R2StorageAdapter default S3Client construction (no injected client) to verify real SDK defaults
    const adapter = new R2StorageAdapter({
      endpoint: 'https://test-account.r2.cloudflarestorage.com',
      region: 'auto',
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key',
      privateBucket: 'shizuku-private',
      publicBucket: 'shizuku-public',
      publicBaseUrl: 'https://media.example.com',
    });

    const url = await adapter.createPresignedPutUrl({
      bucket: 'private',
      key: 'staging/01JFA_UPLOAD',
      contentType: 'image/webp',
      contentLength: 102_400,
      expiresInSeconds: 900,
    });

    const parsed = new URL(url);
    const signedHeadersRaw = parsed.searchParams.get('X-Amz-SignedHeaders') ?? '';
    const signedHeaders = signedHeadersRaw.split(';');
    const paramNamesLower = Array.from(parsed.searchParams.keys()).map((k) => k.toLowerCase());

    expect(signedHeaders).toContain('content-length');
    expect(signedHeaders).toContain('content-type');
    expect(parsed.searchParams.get('X-Amz-Expires')).toBe('900');

    // Guard against aws-sdk-js-v3 #6810 empty-body CRC32 checksum params breaking browser R2 uploads
    expect(paramNamesLower.some((name) => name.startsWith('x-amz-checksum-'))).toBe(false);
    expect(paramNamesLower).not.toContain('x-amz-sdk-checksum-algorithm');
    expect(signedHeaders.some((header) => header.startsWith('x-amz-checksum-'))).toBe(false);
  });

  it('rejects presigned PUT requests over 25MB or with disallowed content types', async () => {
    const adapter = new R2StorageAdapter({
      endpoint: 'https://test-account.r2.cloudflarestorage.com',
      region: 'auto',
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key',
      privateBucket: 'shizuku-private',
      publicBucket: 'shizuku-public',
      publicBaseUrl: 'https://media.example.com',
      client: createTestR2Client(),
    });

    await expect(
      adapter.createPresignedPutUrl({
        bucket: 'private',
        key: 'staging/too-big',
        contentType: 'image/png',
        contentLength: MAX_UPLOAD_BYTES + 1,
        expiresInSeconds: 900,
      }),
    ).rejects.toThrow(StoragePayloadTooLargeError);

    await expect(
      adapter.createPresignedPutUrl({
        bucket: 'private',
        key: 'staging/svg',
        contentType: 'image/svg+xml',
        contentLength: 1024,
        expiresInSeconds: 900,
      }),
    ).rejects.toThrow(StoragePolicyError);
  });

  it('sets MetadataDirective REPLACE and bounded Cache-Control on copyPrivateToPublic and blocks originals/', async () => {
    const client = createTestR2Client();
    const sentCommands: unknown[] = [];
    vi.spyOn(client, 'send').mockImplementation((async (command: unknown) => {
      sentCommands.push(command);
      return {};
    }) as never);

    const adapter = new R2StorageAdapter({
      endpoint: 'https://test-account.r2.cloudflarestorage.com',
      region: 'auto',
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key',
      privateBucket: 'shizuku-private',
      publicBucket: 'shizuku-public',
      publicBaseUrl: 'https://media.example.com',
      client,
    });

    await adapter.copyPrivateToPublic(
      'thumbs/2026/12/m1_640.webp',
      'thumbs/2026/12/m1_640.webp',
      { contentType: 'image/webp' },
    );

    expect(sentCommands).toHaveLength(1);
    const cmd = sentCommands[0];
    expect(cmd).toBeInstanceOf(CopyObjectCommand);
    const input = (cmd as CopyObjectCommand).input;
    expect(input.Bucket).toBe('shizuku-public');
    expect(input.Key).toBe('thumbs/2026/12/m1_640.webp');
    expect(input.CopySource).toBe('shizuku-private/thumbs/2026/12/m1_640.webp');
    expect(input.MetadataDirective).toBe('REPLACE');
    expect(input.CacheControl).toBe(PUBLIC_CACHE_CONTROL);
    expect(input.ContentType).toBe('image/webp');

    // Originals must never be copied or written into the public bucket
    await expect(
      adapter.copyPrivateToPublic('originals/2026/12/m1.png', 'originals/2026/12/m1.png'),
    ).rejects.toThrow(StoragePolicyError);
    await expect(
      adapter.putObject('public', 'originals/2026/12/m1.png', Buffer.from('raw'), 'image/png'),
    ).rejects.toThrow(StoragePolicyError);

    // Deleting a non-existent key treats 404/NoSuchKey as idempotent success
    vi.spyOn(client, 'send').mockRejectedValueOnce({
      name: 'NoSuchKey',
      $metadata: { httpStatusCode: 404 },
    });
    await expect(adapter.deleteObject('public', 'thumbs/2026/12/missing.webp')).resolves.toBeUndefined();

    // Non-404 errors must propagate so callers can preserve public_synced = 1
    vi.spyOn(client, 'send').mockRejectedValueOnce(new Error('R2 temporary outage'));
    await expect(adapter.deleteObject('public', 'thumbs/2026/12/m1_640.webp')).rejects.toThrow(
      'R2 temporary outage',
    );
    expect(new DeleteObjectCommand({ Bucket: 'a', Key: 'b' })).toBeInstanceOf(DeleteObjectCommand);
  });

  it('builds and validates production dual-bucket R2 CORS policies', () => {
    const policy = buildR2CorsPolicies({
      siteOrigins: ['https://shizuku.example.com/'],
    });
    expect(policy.privateBucket[0]?.AllowedOrigins).toEqual(['https://shizuku.example.com']);
    expect(validateR2CorsConfig(policy)).toEqual({ valid: true, errors: [] });

    const insecurePrivateCors = validateR2CorsConfig({
      privateBucket: [
        {
          AllowedOrigins: ['*'],
          AllowedMethods: ['PUT', 'GET', 'HEAD'],
          AllowedHeaders: ['Content-Type'],
        },
      ],
      publicBucket: [
        {
          AllowedOrigins: ['*'],
          AllowedMethods: ['GET', 'HEAD', 'PUT'],
        },
      ],
    });
    expect(insecurePrivateCors.valid).toBe(false);
    expect(insecurePrivateCors.errors.length).toBeGreaterThanOrEqual(3);
  });

  it('supports virtual-hosted-style URLs when forcePathStyle=false and exposes masked-only metadata', async () => {
    const adapter = new R2StorageAdapter({
      endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
      region: 'cn-hangzhou',
      forcePathStyle: false,
      accessKeyId: 'LTAI5tABCDEF123456',
      secretAccessKey: 'NEVER_EXPOSE_IN_METADATA',
      privateBucket: 'shizuku-priv',
      publicBucket: 'shizuku-pub',
      publicBaseUrl: 'https://cdn.example.com/',
    });

    const url = await adapter.createPresignedGetUrl({
      bucket: 'private',
      key: 'thumbs/2026/12/a_640.webp',
      expiresInSeconds: 900,
    });
    const parsed = new URL(url);
    expect(parsed.hostname).toBe('shizuku-priv.oss-cn-hangzhou.aliyuncs.com');
    expect(parsed.pathname).toBe('/thumbs/2026/12/a_640.webp');

    const meta = adapter.getMetadata();
    expect(meta).toEqual({
      endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
      region: 'cn-hangzhou',
      forcePathStyle: false,
      privateBucket: 'shizuku-priv',
      publicBucket: 'shizuku-pub',
      publicBaseUrl: 'https://cdn.example.com',
      accessKeyIdMasked: '****3456',
    });
    expect(JSON.stringify(meta)).not.toContain('NEVER_EXPOSE_IN_METADATA');
    expect(JSON.stringify(meta)).not.toContain('LTAI5tABCDEF123456');
  });

  it('produces byte-identical bucketed GET presigned URLs across seconds, preserves short-TTL accuracy, and serves via fake-s3', async () => {
    // 2026-12-08T10:00:00Z is an exact 30m bucket boundary
    const bucketStart = Date.UTC(2026, 11, 8, 10, 0, 0);
    let nowMs = bucketStart + 5_000;

    const fakeS3 = await startFakeS3Server({
      allowedBuckets: ['shizuku-private', 'shizuku-public'],
    });
    const adapter = new R2StorageAdapter({
      endpoint: fakeS3.endpoint,
      region: 'auto',
      forcePathStyle: true,
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key',
      privateBucket: 'shizuku-private',
      publicBucket: 'shizuku-public',
      publicBaseUrl: `${fakeS3.endpoint}/shizuku-public`,
      now: () => nowMs,
    });

    try {
      const payload = Buffer.from('stable-bucket-webp-bytes');
      await adapter.putObject('private', 'thumbs/2026/12/stable_640.webp', payload, 'image/webp');

      const urlAtT1 = await adapter.createPresignedGetUrl({
        bucket: 'private',
        key: 'thumbs/2026/12/stable_640.webp',
        expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
        stableBucket: true,
      });

      // Advance 5 seconds and then 25 minutes within the same 30-minute bucket
      nowMs = bucketStart + 10_000;
      const urlAtT2 = await adapter.createPresignedGetUrl({
        bucket: 'private',
        key: 'thumbs/2026/12/stable_640.webp',
        expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
        stableBucket: true,
      });

      nowMs = bucketStart + 25 * 60_000;
      const urlNearBucketEnd = await adapter.createPresignedGetUrl({
        bucket: 'private',
        key: 'thumbs/2026/12/stable_640.webp',
        expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
        stableBucket: true,
      });

      expect(urlAtT2).toBe(urlAtT1);
      expect(urlNearBucketEnd).toBe(urlAtT1);

      const parsedStable = new URL(urlAtT1);
      expect(parsedStable.searchParams.get('X-Amz-Date')).toBe('20261208T100000Z');
      expect(parsedStable.searchParams.get('X-Amz-Expires')).toBe(String(PRESIGNED_GET_TTL_SECONDS));

      // Verify fake-s3 actually serves the bucket-signed URL
      const res = await fetch(urlAtT1);
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer())).toEqual(payload);

      // Short TTL (60s) near the end of a bucket (t = +25m) must NOT snap back to bucketStart (which would be expired!)
      const shortWindow = resolvePresignGetWindow(nowMs, 60, true);
      expect(shortWindow.bucketed).toBe(false);
      expect(shortWindow.signingDateMs).toBe(nowMs);
      expect(shortWindow.expiresAtSec).toBe(Math.floor(nowMs / 1000) + 60);

      const shortUrl = await adapter.createPresignedGetUrl({
        bucket: 'private',
        key: 'thumbs/2026/12/stable_640.webp',
        expiresInSeconds: 60,
        stableBucket: true,
      });
      const parsedShort = new URL(shortUrl);
      expect(parsedShort.searchParams.get('X-Amz-Date')).toBe('20261208T102500Z');
      expect(parsedShort.searchParams.get('X-Amz-Expires')).toBe('60');

      // Moving into the next 30-minute bucket rotates the stable URL cleanly
      nowMs = bucketStart + 30 * 60_000 + 2_000;
      const nextBucketUrl = await adapter.createPresignedGetUrl({
        bucket: 'private',
        key: 'thumbs/2026/12/stable_640.webp',
        expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
        stableBucket: true,
      });
      expect(nextBucketUrl).not.toBe(urlAtT1);
      expect(new URL(nextBucketUrl).searchParams.get('X-Amz-Date')).toBe('20261208T103000Z');
    } finally {
      adapter.destroy();
      await fakeS3.close();
    }
  });
});
