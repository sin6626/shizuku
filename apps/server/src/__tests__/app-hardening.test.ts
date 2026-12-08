import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ApiErrorResponseSchema } from '@shizuku/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { API_BODY_LIMIT_BYTES, createApp, sanitizeErrorMessage } from '../app.js';
import { hashPassword } from '../auth/password.js';
import { createApiToken } from '../auth/tokens.js';
import { createDatabase, media, storageProfiles, type DatabaseHandle } from '../db/index.js';
import { LocalS3MockAdapter } from '../storage/local-mock.js';
import { deriveStorageSecretKey, sealSecret } from '../storage/secret-box.js';

const SESSION_SECRET = 'hardening-test-session-secret-0123456789abcdef0123456789abcdef';
const SITE_BASE_URL = 'http://127.0.0.1:4190';

describe('App hardening: /api/* 1MB body limit and sanitized 500 error logging', () => {
  let tmpDir: string;
  let db: DatabaseHandle;
  let storage: LocalS3MockAdapter;
  let adminHash: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'shizuku-hardening-'));
    db = createDatabase(':memory:');
    storage = new LocalS3MockAdapter({
      rootDir: path.join(tmpDir, 'mock-s3'),
      baseUrl: SITE_BASE_URL,
      publicBaseUrl: `${SITE_BASE_URL}/_mock-s3/public`,
      signingSecret: SESSION_SECRET,
    });
    adminHash = await hashPassword('hardening-admin-pass');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    db.close();
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('rejects >1MB JSON payloads on /api/* (with or without Content-Length) with 413 while preserving >1MB /_mock-s3 uploads', async () => {
    const app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
    });

    const oversizedPayload = JSON.stringify({
      password: 'a'.repeat(API_BODY_LIMIT_BYTES + 1024),
    });
    const oversizedBytes = Buffer.byteLength(oversizedPayload, 'utf8');
    expect(oversizedBytes).toBeGreaterThan(API_BODY_LIMIT_BYTES);

    // 1. Oversized POST /api/v1/auth/login with explicit Content-Length -> 413 PAYLOAD_TOO_LARGE
    const loginWithLength = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(oversizedBytes),
      },
      body: oversizedPayload,
    });
    expect(loginWithLength.status).toBe(413);
    const body1 = ApiErrorResponseSchema.parse(await loginWithLength.json());
    expect(body1.error.code).toBe('PAYLOAD_TOO_LARGE');

    // 2. Oversized streamed request without Content-Length -> 413 PAYLOAD_TOO_LARGE
    const chunk = new Uint8Array(64 * 1024).fill(97);
    const totalChunks = Math.ceil((API_BODY_LIMIT_BYTES + 65_536) / chunk.byteLength);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < totalChunks; i += 1) {
          controller.enqueue(chunk);
        }
        controller.close();
      },
    });
    const streamedRes = await app.request(
      new Request(`${SITE_BASE_URL}/api/v1/uploads/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: stream,
        duplex: 'half',
      } as RequestInit),
    );
    expect(streamedRes.status).toBe(413);
    const body2 = ApiErrorResponseSchema.parse(await streamedRes.json());
    expect(body2.error.code).toBe('PAYLOAD_TOO_LARGE');

    // 3. /_mock-s3 binary upload >1MB (1.2 MiB) MUST still succeed (25MB cap applies there, not 1MB)
    const uploadSize = Math.floor(1.2 * 1024 * 1024);
    const binaryPayload = Buffer.alloc(uploadSize, 0x42);
    const putUrl = await storage.createPresignedPutUrl({
      bucket: 'private',
      key: 'staging/up_large_ok',
      contentType: 'image/png',
      contentLength: uploadSize,
      expiresInSeconds: 900,
    });
    const mockPutPath = new URL(putUrl).pathname + new URL(putUrl).search;
    const mockPutRes = await app.request(mockPutPath, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/png',
        'Content-Length': String(uploadSize),
      },
      body: binaryPayload,
    });
    expect(mockPutRes.status).toBe(200);
  });

  it('logs sanitized error details on unhandled 500 without leaking Authorization, Cookie, query, or secrets', async () => {
    const loggedMessages: string[] = [];
    const customLogger = {
      error: (...args: unknown[]) => {
        loggedMessages.push(args.map((a) => String(a)).join(' '));
      },
    };

    const app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
      logger: customLogger,
    });

    // Force an unhandled error in a real /api/* handler by mocking sqlite.prepare to throw with embedded sensitive patterns
    const leakedToken = 'shz_sensitive_token_value_999';
    const prepareSpy = vi.spyOn(db.sqlite, 'prepare').mockImplementation(() => {
      throw new Error(
        `DB boom with Bearer ${leakedToken} and ${adminHash} and ${leakedToken}`,
      );
    });

    const apiRes = await app.request('/api/v1/public/wall?q=TOP_SECRET_QUERY', {
      method: 'GET',
      headers: {
        Authorization: 'Bearer HEADER_SECRET_TOKEN_XYZ',
        Cookie: 'shizuku_session=HEADER_SECRET_COOKIE_XYZ',
      },
    });
    expect(apiRes.status).toBe(500);
    const apiErr = ApiErrorResponseSchema.parse(await apiRes.json());
    expect(apiErr).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
      },
    });

    expect(loggedMessages).toHaveLength(1);
    const logLine = loggedMessages[0]!;
    expect(logLine).toContain('GET /api/v1/public/wall');
    expect(logLine).toContain('DB boom');
    expect(logLine).toContain('[REDACTED]');
    expect(logLine).toContain('[REDACTED_TOKEN]');
    expect(logLine).toContain('[REDACTED_HASH]');
    expect(logLine).not.toContain('HEADER_SECRET_TOKEN_XYZ');
    expect(logLine).not.toContain('HEADER_SECRET_COOKIE_XYZ');
    expect(logLine).not.toContain('TOP_SECRET_QUERY');
    expect(logLine).not.toContain(leakedToken);
    expect(logLine).not.toContain(adminHash);

    // Non-API route 500 also logs via console.error by default when no custom logger is provided
    prepareSpy.mockImplementation(() => {
      throw new Error('Unexpected render failure');
    });
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const defaultLoggerApp = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
    });
    const pageRes = await defaultLoggerApp.request('/');
    expect(pageRes.status).toBe(500);
    expect(await pageRes.text()).toBe('Internal Server Error');
    expect(consoleSpy).toHaveBeenCalledTimes(1);
    expect(String(consoleSpy.mock.calls[0]?.[0])).toContain('GET /');
    expect(String(consoleSpy.mock.calls[0]?.[0])).toContain('Unexpected render failure');

    expect(sanitizeErrorMessage('line1\nline2')).toBe('line1 line2');
  });

  it('maps StorageProfileUnavailableError to 503 STORAGE_UNAVAILABLE without leaking internal details', async () => {
    const now = 1_764_691_200_000;
    const lostKey = deriveStorageSecretKey('lost-key-for-hardening-0123456789abcdef0123456789');
    const lockedId = '01JFA_LOCKED_PROFILE_INTERNAL';

    db.db
      .insert(storageProfiles)
      .values({
        id: lockedId,
        name: 'Locked S3',
        provider: 's3',
        endpoint: 'https://s3.example.com',
        region: 'us-east-1',
        forcePathStyle: 1,
        accessKeyId: 'AKIA1234567890ABCD',
        secretCiphertext: sealSecret(lostKey, lockedId, 'super-secret-never-shown'),
        privateBucket: 'priv-b',
        publicBucket: 'pub-b',
        publicBaseUrl: 'https://pub.example.com',
        isActive: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    db.db
      .insert(media)
      .values({
        id: 'm_locked_item',
        sha256: 'a'.repeat(64),
        mediaType: 'image',
        mimeType: 'image/png',
        sizeBytes: 128,
        width: 100,
        height: 100,
        originalKey: 'originals/2026/12/m_locked_item.png',
        displayKey: 'display/2026/12/m_locked_item_1920.webp',
        thumbKey: 'thumbs/2026/12/m_locked_item_640.webp',
        thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
        storageProfileId: lockedId,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const token = createApiToken(db.sqlite, { name: 'Reader', scopes: ['read', 'write'] }, now);
    const app = createApp({
      sqlite: db.sqlite,
      storage,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
      logger: { error: () => undefined },
    });

    const res = await app.request('/api/v1/media/m_locked_item', {
      headers: { Authorization: `Bearer ${token.plainToken}` },
    });
    expect(res.status).toBe(503);
    const bodyText = await res.text();
    expect(bodyText).not.toContain(lockedId);
    expect(bodyText).not.toContain('super-secret-never-shown');
    expect(ApiErrorResponseSchema.parse(JSON.parse(bodyText))).toEqual({
      error: {
        code: 'STORAGE_UNAVAILABLE',
        message: 'Storage profile is currently unavailable',
      },
    });
  });
});
