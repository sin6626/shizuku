import { z } from 'zod';

import { HttpUrlSchema } from './constants.js';

export const ENV_STORAGE_PROFILE_ID = 'env' as const;
export const MAX_STORAGE_PROFILES = 20;

export const LOCKED_STORAGE_FIELDS = [
  'endpoint',
  'privateBucket',
  'publicBucket',
  'forcePathStyle',
] as const;
export type LockedStorageField = (typeof LOCKED_STORAGE_FIELDS)[number];

export const StorageProviderSchema = z.enum(['r2', 's3']);
export type StorageProvider = z.infer<typeof StorageProviderSchema>;

export const StorageProfileSourceSchema = z.enum(['env', 'custom']);
export type StorageProfileSource = z.infer<typeof StorageProfileSourceSchema>;

export const StorageProfileKindSchema = z.enum(['local-mock', 's3']);
export type StorageProfileKind = z.infer<typeof StorageProfileKindSchema>;

export const StorageProfileStatusSchema = z.enum(['ready', 'locked']);
export type StorageProfileStatus = z.infer<typeof StorageProfileStatusSchema>;

export const BucketNameSchema = z
  .string()
  .trim()
  .regex(
    /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/,
    'Bucket name must be 3-63 characters using lowercase letters, digits, dots, and hyphens',
  );

const OptionalTrimmedSecretSchema = z
  .string()
  .trim()
  .max(1024)
  .transform((value) => (value.length === 0 ? undefined : value))
  .optional();

const StorageProfileBaseFields = {
  name: z.string().trim().min(1).max(60),
  provider: StorageProviderSchema,
  endpoint: HttpUrlSchema,
  region: z.string().trim().min(1).max(64),
  forcePathStyle: z.boolean(),
  accessKeyId: z.string().trim().min(1).max(256),
  secretAccessKey: z.string().trim().min(1).max(1024),
  privateBucket: BucketNameSchema,
  publicBucket: BucketNameSchema,
  publicBaseUrl: HttpUrlSchema,
};

export const CreateStorageProfileInputSchema = z
  .object(StorageProfileBaseFields)
  .strict()
  .refine((v) => v.privateBucket !== v.publicBucket, {
    message: '私有桶和公开桶必须是两个不同的桶',
    path: ['publicBucket'],
  });
export type CreateStorageProfileInput = z.infer<typeof CreateStorageProfileInputSchema>;

export const UpdateStorageProfileInputSchema = z
  .object({
    name: StorageProfileBaseFields.name.optional(),
    provider: StorageProfileBaseFields.provider.optional(),
    endpoint: StorageProfileBaseFields.endpoint.optional(),
    region: StorageProfileBaseFields.region.optional(),
    forcePathStyle: StorageProfileBaseFields.forcePathStyle.optional(),
    accessKeyId: StorageProfileBaseFields.accessKeyId.optional(),
    secretAccessKey: OptionalTrimmedSecretSchema,
    privateBucket: StorageProfileBaseFields.privateBucket.optional(),
    publicBucket: StorageProfileBaseFields.publicBucket.optional(),
    publicBaseUrl: StorageProfileBaseFields.publicBaseUrl.optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.privateBucket === undefined ||
      v.publicBucket === undefined ||
      v.privateBucket !== v.publicBucket,
    {
      message: '私有桶和公开桶必须是两个不同的桶',
      path: ['publicBucket'],
    },
  );
export type UpdateStorageProfileInput = z.infer<typeof UpdateStorageProfileInputSchema>;

export const TestStorageProfileInputSchema = z
  .object({
    name: z.string().trim().max(60).optional(),
    provider: StorageProfileBaseFields.provider,
    endpoint: StorageProfileBaseFields.endpoint,
    region: StorageProfileBaseFields.region,
    forcePathStyle: StorageProfileBaseFields.forcePathStyle,
    accessKeyId: StorageProfileBaseFields.accessKeyId,
    secretAccessKey: OptionalTrimmedSecretSchema,
    privateBucket: StorageProfileBaseFields.privateBucket,
    publicBucket: StorageProfileBaseFields.publicBucket,
    publicBaseUrl: StorageProfileBaseFields.publicBaseUrl,
    baseProfileId: z.string().trim().min(1).max(64).optional(),
  })
  .strict()
  .refine((v) => v.privateBucket !== v.publicBucket, {
    message: '私有桶和公开桶必须是两个不同的桶',
    path: ['publicBucket'],
  })
  .refine((v) => v.secretAccessKey !== undefined || v.baseProfileId !== undefined, {
    message: 'Secret Access Key is required when baseProfileId is not provided',
    path: ['secretAccessKey'],
  });
export type TestStorageProfileInput = z.infer<typeof TestStorageProfileInputSchema>;

export const StorageProfileDTOSchema = z
  .object({
    id: z.string().min(1),
    source: StorageProfileSourceSchema,
    kind: StorageProfileKindSchema,
    provider: StorageProviderSchema.nullable(),
    name: z.string(),
    endpoint: z.string().nullable(),
    region: z.string().nullable(),
    forcePathStyle: z.boolean().nullable(),
    privateBucket: z.string().nullable(),
    publicBucket: z.string().nullable(),
    publicBaseUrl: z.string(),
    accessKeyIdMasked: z.string().nullable(),
    hasSecret: z.boolean(),
    isActive: z.boolean(),
    status: StorageProfileStatusSchema,
    mediaCount: z.number().int().nonnegative(),
    editable: z.boolean(),
    deletable: z.boolean(),
    lockedFields: z.array(z.string()),
    createdAt: z.number().int().nullable(),
    updatedAt: z.number().int().nullable(),
  })
  .strict();
export type StorageProfileDTO = z.infer<typeof StorageProfileDTOSchema>;

export const StorageCheckIdSchema = z.enum([
  'endpoint',
  'privateWrite',
  'privateRead',
  'publicCopy',
  'publicUrl',
  'cors',
  'cleanup',
]);
export type StorageCheckId = z.infer<typeof StorageCheckIdSchema>;

export const StorageCheckStatusSchema = z.enum(['pass', 'warn', 'fail', 'skipped']);
export type StorageCheckStatus = z.infer<typeof StorageCheckStatusSchema>;

export const StorageCheckReasonSchema = z.enum([
  'ENDPOINT_INVALID',
  'ENDPOINT_BLOCKED',
  'DNS_FAILED',
  'CONNECTION_FAILED',
  'TLS_FAILED',
  'TIMEOUT',
  'INVALID_ACCESS_KEY',
  'SIGNATURE_MISMATCH',
  'ACCESS_DENIED',
  'BUCKET_NOT_FOUND',
  'PUBLIC_URL_UNREACHABLE',
  'PUBLIC_URL_DENIED',
  'PUBLIC_URL_NOT_FOUND',
  'PUBLIC_URL_MISMATCH',
  'CORS_NOT_ALLOWED',
  'CLEANUP_FAILED',
  'UNKNOWN',
]);
export type StorageCheckReason = z.infer<typeof StorageCheckReasonSchema>;

export const StorageCheckItemSchema = z
  .object({
    id: StorageCheckIdSchema,
    status: StorageCheckStatusSchema,
    reason: StorageCheckReasonSchema.optional(),
  })
  .strict();
export type StorageCheckItem = z.infer<typeof StorageCheckItemSchema>;

export const StorageTestResultSchema = z
  .object({
    ok: z.boolean(),
    durationMs: z.number().int().nonnegative(),
    checks: z.array(StorageCheckItemSchema),
  })
  .strict();
export type StorageTestResult = z.infer<typeof StorageTestResultSchema>;

export const StorageProfilesListResponseSchema = z
  .object({
    items: z.array(StorageProfileDTOSchema),
    activeId: z.string().min(1),
  })
  .strict();
export type StorageProfilesListResponse = z.infer<typeof StorageProfilesListResponseSchema>;

export const StorageProfileMutationResponseSchema = z
  .object({
    profile: StorageProfileDTOSchema,
    test: StorageTestResultSchema,
  })
  .strict();
export type StorageProfileMutationResponse = z.infer<typeof StorageProfileMutationResponseSchema>;

export const StorageProfileDeleteResponseSchema = z
  .object({
    id: z.string().min(1),
    deleted: z.literal(true),
  })
  .strict();
export type StorageProfileDeleteResponse = z.infer<typeof StorageProfileDeleteResponseSchema>;

export const StorageProfileActivateResponseSchema = z
  .object({
    activeId: z.string().min(1),
    test: StorageTestResultSchema,
  })
  .strict();
export type StorageProfileActivateResponse = z.infer<typeof StorageProfileActivateResponseSchema>;
