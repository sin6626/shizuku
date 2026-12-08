import { describe, expect, it } from 'vitest';

import {
  ApiErrorCodeSchema,
  CreateStorageProfileInputSchema,
  StorageProfileDTOSchema,
  StorageTestResultSchema,
  TestStorageProfileInputSchema,
  UpdateStorageProfileInputSchema,
} from '../index.js';

function makeValidProfileDto() {
  return {
    id: '01JFA1B2C3D4E5F6G7H8J9K0LM',
    source: 'custom' as const,
    kind: 's3' as const,
    provider: 'r2' as const,
    name: 'Backup R2',
    endpoint: 'https://acc123.r2.cloudflarestorage.com',
    region: 'auto',
    forcePathStyle: true,
    privateBucket: 'shizuku-private',
    publicBucket: 'shizuku-public',
    publicBaseUrl: 'https://media.example.com',
    accessKeyIdMasked: '****abcd',
    hasSecret: true,
    isActive: false,
    status: 'ready' as const,
    mediaCount: 0,
    editable: true,
    deletable: true,
    lockedFields: [],
    createdAt: 1_764_691_200_000,
    updatedAt: 1_764_691_200_000,
  };
}

function makeValidCreateInput() {
  return {
    name: '  Backup S3  ',
    provider: 's3' as const,
    endpoint: 'https://s3.example.com',
    region: 'us-east-1',
    forcePathStyle: true,
    accessKeyId: '  AKIA1234567890ABCD  ',
    secretAccessKey: '  super-secret-value  ',
    privateBucket: 'shizuku-private',
    publicBucket: 'shizuku-public',
    publicBaseUrl: 'https://cdn.example.com',
  };
}

describe('Storage profile shared schemas and DTO strictness', () => {
  it('accepts a valid StorageProfileDTO and rejects secretAccessKey, secretCiphertext, or raw accessKeyId', () => {
    const valid = makeValidProfileDto();
    expect(StorageProfileDTOSchema.parse(valid)).toEqual(valid);

    const leakedVariants = [
      { ...valid, secretAccessKey: 'plain-secret' },
      { ...valid, secretCiphertext: 'v1.iv.tag.ct' },
      { ...valid, secret_ciphertext: 'v1.iv.tag.ct' },
      { ...valid, accessKeyId: 'AKIA1234567890ABCD' },
      { ...valid, unknownExtra: true },
    ];

    for (const leaked of leakedVariants) {
      expect(StorageProfileDTOSchema.safeParse(leaked).success).toBe(false);
    }
  });

  it('validates CreateStorageProfileInput, trims credentials, and rejects identical private/public buckets', () => {
    const parsed = CreateStorageProfileInputSchema.parse(makeValidCreateInput());
    expect(parsed.name).toBe('Backup S3');
    expect(parsed.accessKeyId).toBe('AKIA1234567890ABCD');
    expect(parsed.secretAccessKey).toBe('super-secret-value');

    expect(
      CreateStorageProfileInputSchema.safeParse({
        ...makeValidCreateInput(),
        publicBucket: 'shizuku-private',
      }).success,
    ).toBe(false);

    expect(
      CreateStorageProfileInputSchema.safeParse({
        ...makeValidCreateInput(),
        privateBucket: 'INVALID_BUCKET',
      }).success,
    ).toBe(false);

    expect(
      CreateStorageProfileInputSchema.safeParse({
        ...makeValidCreateInput(),
        secretAccessKey: '   ',
      }).success,
    ).toBe(false);
  });

  it('allows empty PATCH payload, normalizes blank secretAccessKey to undefined, and rejects identical buckets', () => {
    expect(UpdateStorageProfileInputSchema.parse({})).toEqual({});

    const blankSecret = UpdateStorageProfileInputSchema.parse({
      name: 'Renamed',
      secretAccessKey: '   ',
    });
    expect(blankSecret).toEqual({
      name: 'Renamed',
      secretAccessKey: undefined,
    });

    expect(
      UpdateStorageProfileInputSchema.safeParse({
        privateBucket: 'same-bucket',
        publicBucket: 'same-bucket',
      }).success,
    ).toBe(false);

    expect(
      UpdateStorageProfileInputSchema.safeParse({
        unknownField: 'nope',
      }).success,
    ).toBe(false);
  });

  it('validates TestStorageProfileInput with and without baseProfileId', () => {
    const draft = makeValidCreateInput();
    expect(TestStorageProfileInputSchema.safeParse(draft).success).toBe(true);

    const withoutSecretNoBase = {
      ...draft,
      secretAccessKey: '',
    };
    expect(TestStorageProfileInputSchema.safeParse(withoutSecretNoBase).success).toBe(false);

    const withoutSecretWithBase = TestStorageProfileInputSchema.parse({
      ...draft,
      secretAccessKey: '   ',
      baseProfileId: '01JFA1B2C3D4E5F6G7H8J9K0LM',
    });
    expect(withoutSecretWithBase.secretAccessKey).toBeUndefined();
    expect(withoutSecretWithBase.baseProfileId).toBe('01JFA1B2C3D4E5F6G7H8J9K0LM');
  });

  it('validates StorageTestResult and new storage API error codes', () => {
    expect(ApiErrorCodeSchema.parse('STORAGE_TEST_FAILED')).toBe('STORAGE_TEST_FAILED');
    expect(ApiErrorCodeSchema.parse('STORAGE_UNAVAILABLE')).toBe('STORAGE_UNAVAILABLE');

    const result = StorageTestResultSchema.parse({
      ok: true,
      durationMs: 120,
      checks: [
        { id: 'endpoint', status: 'pass' },
        { id: 'privateWrite', status: 'pass' },
        { id: 'privateRead', status: 'pass' },
        { id: 'publicCopy', status: 'pass' },
        { id: 'publicUrl', status: 'pass' },
        { id: 'cors', status: 'warn', reason: 'CORS_NOT_ALLOWED' },
        { id: 'cleanup', status: 'pass' },
      ],
    });
    expect(result.ok).toBe(true);

    expect(
      StorageTestResultSchema.safeParse({
        ...result,
        rawResponseBody: 'should-not-pass-strict',
      }).success,
    ).toBe(false);
  });
});
