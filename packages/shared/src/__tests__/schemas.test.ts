import { describe, expect, it } from 'vitest';

import {
  ApiErrorResponseSchema,
  ApiTokenSummarySchema,
  CollectionCreateInputSchema,
  CreateApiTokenInputSchema,
  DEFAULT_PAGE_LIMIT,
  MAX_BATCH_SIZE,
  MAX_PAGE_LIMIT,
  MAX_UPLOAD_BYTES,
  MediaBatchRequestSchema,
  MediaListQuerySchema,
  OwnerUpdateInputSchema,
  PublicCollectionDetailQuerySchema,
  PublicCollectionsResponseSchema,
  PublicWallQuerySchema,
  TokenScopeSchema,
  UploadInitInputSchema,
  UploadInitResponseSchema,
  VisibilitySchema,
  createApiErrorResponse,
} from '../index.js';

const VALID_SHA256_UPPER = 'ABCDEF0123456789'.repeat(4);
const VALID_SHA256_LOWER = VALID_SHA256_UPPER.toLowerCase();

describe('Upload schema boundary validation', () => {
  it('accepts exact 25MB limit and normalizes sha256 to lowercase', () => {
    const parsed = UploadInitInputSchema.parse({
      sha256: VALID_SHA256_UPPER,
      mimeType: 'image/png',
      sizeBytes: MAX_UPLOAD_BYTES,
      tags: ['wallpaper'],
    });

    expect(parsed.sha256).toBe(VALID_SHA256_LOWER);
    expect(parsed.sizeBytes).toBe(25 * 1024 * 1024);
  });

  it('rejects uploads exceeding 25MB, non-positive sizes, invalid hashes, and disallowed MIME types', () => {
    expect(
      UploadInitInputSchema.safeParse({
        sha256: VALID_SHA256_LOWER,
        mimeType: 'image/jpeg',
        sizeBytes: MAX_UPLOAD_BYTES + 1,
      }).success,
    ).toBe(false);

    expect(
      UploadInitInputSchema.safeParse({
        sha256: VALID_SHA256_LOWER,
        mimeType: 'image/jpeg',
        sizeBytes: 0,
      }).success,
    ).toBe(false);

    expect(
      UploadInitInputSchema.safeParse({
        sha256: 'not-a-valid-sha256',
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
      }).success,
    ).toBe(false);

    expect(
      UploadInitInputSchema.safeParse({
        sha256: VALID_SHA256_LOWER,
        mimeType: 'image/svg+xml',
        sizeBytes: 1024,
      }).success,
    ).toBe(false);
  });

  it('validates upload init discriminated union responses', () => {
    const parsed = UploadInitResponseSchema.parse({
      status: 'upload_required',
      uploadId: '01JFA_UPLOAD',
      putUrl: '/_mock-s3/private/staging/01JFA_UPLOAD?sig=abc',
      expiresAt: 1_764_692_100_000,
      requiredHeaders: {
        'content-type': 'image/webp',
        'content-length': '2048',
      },
    });
    expect(parsed.status).toBe('upload_required');

    expect(
      UploadInitResponseSchema.safeParse({
        status: 'upload_required',
        uploadId: '01JFA_UPLOAD',
      }).success,
    ).toBe(false);
  });
});

describe('Public & private query boundary validation', () => {
  it('parses valid public wall and collection queries with defaults', () => {
    const wallQuery = PublicWallQuerySchema.parse({});
    expect(wallQuery.limit).toBe(DEFAULT_PAGE_LIMIT);
    expect(wallQuery.q).toBeUndefined();

    const filtered = PublicCollectionDetailQuerySchema.parse({
      q: '  蓝白画册  ',
      tag: ' illustration ',
      cursor: 'eyJjcmVhdGVkQXQiOjE3NjQ2OTEyMDB9',
      limit: String(MAX_PAGE_LIMIT),
    });
    expect(filtered).toEqual({
      q: '蓝白画册',
      tag: 'illustration',
      cursor: 'eyJjcmVhdGVkQXQiOjE3NjQ2OTEyMDB9',
      limit: MAX_PAGE_LIMIT,
    });
  });

  it('rejects invalid cursor, limit, or unknown private filter params on public queries', () => {
    const invalidInputs = [
      { cursor: '' },
      { cursor: 'bad cursor with spaces' },
      { cursor: '../etc/passwd' },
      { cursor: 'a'.repeat(257) },
      { limit: 0 },
      { limit: -5 },
      { limit: MAX_PAGE_LIMIT + 1 },
      { limit: '101' },
      { limit: '12.5' },
      { limit: '' },
      { limit: 'abc' },
      { visibility: 'private' },
      { trash: 'only' },
    ];

    for (const input of invalidInputs) {
      expect(PublicWallQuerySchema.safeParse(input).success).toBe(false);
      expect(PublicCollectionDetailQuerySchema.safeParse(input).success).toBe(false);
    }
  });

  it('validates MediaListQuery time bounds, booleans, and enums', () => {
    const parsed = MediaListQuerySchema.parse({
      q: '猫',
      unorganized: 'true',
      from: '1000',
      to: '2000',
      visibility: 'private',
      trash: 'exclude',
      limit: '24',
    });
    expect(parsed.unorganized).toBe(true);
    expect(parsed.from).toBe(1000);
    expect(parsed.to).toBe(2000);
    expect(parsed.limit).toBe(24);

    expect(
      MediaListQuerySchema.safeParse({
        from: 3000,
        to: 2000,
      }).success,
    ).toBe(false);

    expect(VisibilitySchema.safeParse('unlisted').success).toBe(false);
    expect(MediaListQuerySchema.safeParse({ visibility: 'unlisted' }).success).toBe(false);
    expect(MediaListQuerySchema.safeParse({ trash: 'all' }).success).toBe(false);
  });
});

describe('Batch requests, tokens, collections, and API errors', () => {
  it('enforces discriminated union payloads on MediaBatchRequestSchema', () => {
    expect(
      MediaBatchRequestSchema.safeParse({
        ids: ['m1', 'm2'],
        action: 'set_visibility',
        payload: { visibility: 'public' },
      }).success,
    ).toBe(true);

    expect(
      MediaBatchRequestSchema.safeParse({
        ids: ['m1'],
        action: 'trash',
      }).success,
    ).toBe(true);

    expect(
      MediaBatchRequestSchema.safeParse({
        ids: [],
        action: 'trash',
      }).success,
    ).toBe(false);

    expect(
      MediaBatchRequestSchema.safeParse({
        ids: Array.from({ length: MAX_BATCH_SIZE + 1 }, (_, i) => `m_${i}`),
        action: 'trash',
      }).success,
    ).toBe(false);

    expect(
      MediaBatchRequestSchema.safeParse({
        ids: ['m1'],
        action: 'set_visibility',
      }).success,
    ).toBe(false);

    expect(
      MediaBatchRequestSchema.safeParse({
        ids: ['m1'],
        action: 'trash',
        payload: { visibility: 'public' },
      }).success,
    ).toBe(false);
  });

  it('validates token scopes (read | write | admin) and restricts creatable API tokens to read | write', () => {
    expect(TokenScopeSchema.parse('read')).toBe('read');
    expect(TokenScopeSchema.parse('write')).toBe('write');
    expect(TokenScopeSchema.parse('admin')).toBe('admin');
    expect(TokenScopeSchema.safeParse('superuser').success).toBe(false);

    expect(
      CreateApiTokenInputSchema.safeParse({
        name: 'Android App',
        scopes: ['read', 'write'],
      }).success,
    ).toBe(true);

    expect(
      CreateApiTokenInputSchema.safeParse({
        name: 'Escalated Token',
        scopes: ['admin'],
      }).success,
    ).toBe(false);

    expect(
      CreateApiTokenInputSchema.safeParse({
        name: 'Duplicate Scopes',
        scopes: ['read', 'read'],
      }).success,
    ).toBe(false);

    expect(
      ApiTokenSummarySchema.safeParse({
        id: 'tok_1',
        name: 'Agent Read',
        tokenPrefix: 'shz_ab12cd',
        scopes: ['read'],
        lastUsedAt: null,
        createdAt: 1_764_691_200_000,
        revokedAt: null,
        plainToken: 'should-fail-strict',
      }).success,
    ).toBe(false);
  });

  it('validates public collection responses, slug format, and unified API error responses', () => {
    expect(
      PublicCollectionsResponseSchema.safeParse({
        items: [
          {
            id: 'col_1',
            slug: 'cobalt-favorites',
            name: 'Cobalt Favorites',
            description: '',
            coverThumbUrl: '/_mock-s3/public/thumbs/2026/12/a_640.webp',
            publicMediaCount: 12,
            sortOrder: 0,
          },
        ],
        wallCount: 30,
        owner: { name: 'Sin', avatarUrl: '/_mock-s3/public/site/owner-0123456789ab.webp' },
      }).success,
    ).toBe(true);

    // The owner carries a name and a face only; anything else (an email) is refused
    for (const owner of [undefined, { name: null, avatarUrl: null, email: 'a@b.c' }]) {
      expect(
        PublicCollectionsResponseSchema.safeParse({ items: [], wallCount: 0, owner }).success,
      ).toBe(false);
    }

    expect(
      CollectionCreateInputSchema.safeParse({
        name: 'Invalid Slug',
        slug: 'Has_Upper_And_Underscore',
      }).success,
    ).toBe(false);

    const err = createApiErrorResponse('SHA256_MISMATCH', 'Uploaded content hash mismatch', {
      uploadId: 'up_1',
    });
    expect(ApiErrorResponseSchema.parse(err)).toEqual(err);
    expect(
      ApiErrorResponseSchema.safeParse({
        error: { code: 'UNKNOWN_CODE', message: 'nope' },
      }).success,
    ).toBe(false);
  });
});

describe('Owner name override', () => {
  it('trims, keeps 1 to 40 characters, and takes null to follow the sign-in again', () => {
    expect(OwnerUpdateInputSchema.parse({ customName: '  雫  ' })).toEqual({ customName: '雫' });
    expect(OwnerUpdateInputSchema.parse({ customName: null })).toEqual({ customName: null });
    for (const customName of ['   ', 'x'.repeat(41), undefined]) {
      expect(OwnerUpdateInputSchema.safeParse({ customName }).success).toBe(false);
    }
    expect(OwnerUpdateInputSchema.safeParse({ customName: 'x'.repeat(40) }).success).toBe(true);
  });
});
