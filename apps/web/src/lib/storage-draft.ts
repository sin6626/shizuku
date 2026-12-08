import {
  CreateStorageProfileInputSchema,
  type CreateStorageProfileInput,
  type StorageProfileDTO,
  type StorageProvider,
  type TestStorageProfileInput,
  type UpdateStorageProfileInput,
} from '@shizuku/shared';

import { STORAGE_FIELD_LABELS, r2AccountId, r2Endpoint } from './storage-copy';

/** What the add / edit dialog holds. R2 asks only for the account id and fills in the rest. */
export interface StorageDraft {
  readonly provider: StorageProvider;
  readonly name: string;
  readonly accountId: string;
  readonly endpoint: string;
  readonly region: string;
  readonly forcePathStyle: boolean;
  /** Blank while editing means "keep the stored one". */
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly privateBucket: string;
  readonly publicBucket: string;
  readonly publicBaseUrl: string;
}

export const EMPTY_DRAFT: StorageDraft = {
  provider: 'r2',
  name: '',
  accountId: '',
  endpoint: '',
  region: 'us-east-1',
  forcePathStyle: true,
  accessKeyId: '',
  secretAccessKey: '',
  privateBucket: '',
  publicBucket: '',
  publicBaseUrl: '',
};

export function draftFromProfile(profile: StorageProfileDTO): StorageDraft {
  const accountId = r2AccountId(profile.endpoint);
  return {
    // An "R2" whose endpoint is not an R2 address is edited as plain S3, so nothing is hidden
    provider: profile.provider === 'r2' && accountId ? 'r2' : 's3',
    name: profile.name,
    accountId: accountId ?? '',
    endpoint: profile.endpoint ?? '',
    region: profile.region ?? EMPTY_DRAFT.region,
    forcePathStyle: profile.forcePathStyle ?? true,
    accessKeyId: '',
    secretAccessKey: '',
    privateBucket: profile.privateBucket ?? '',
    publicBucket: profile.publicBucket ?? '',
    publicBaseUrl: profile.publicBaseUrl,
  };
}

/** The connection the draft describes, with R2 filled in the only way R2 works. */
function resolved(draft: StorageDraft) {
  const r2 = draft.provider === 'r2';
  return {
    name: draft.name.trim(),
    provider: draft.provider,
    endpoint: r2 ? r2Endpoint(draft.accountId) : draft.endpoint.trim(),
    region: r2 ? 'auto' : draft.region.trim(),
    forcePathStyle: r2 ? true : draft.forcePathStyle,
    privateBucket: draft.privateBucket.trim(),
    publicBucket: draft.publicBucket.trim(),
    publicBaseUrl: draft.publicBaseUrl.trim(),
  };
}

const sameUrl = (a: string | null, b: string) =>
  (a ?? '').replace(/\/+$/, '').toLowerCase() === b.replace(/\/+$/, '').toLowerCase();

/** Editing: a new address or a new key id cannot reuse the stored secret. */
export function needsNewSecret(draft: StorageDraft, profile: StorageProfileDTO | null): boolean {
  if (profile === null || profile.status === 'locked') {
    return true;
  }
  return draft.accessKeyId.trim().length > 0 || !sameUrl(profile.endpoint, resolved(draft).endpoint);
}

/** Only what changed: unchanged locked fields are never sent, so a profile with pictures can be renamed. */
export function buildUpdateInput(
  draft: StorageDraft,
  profile: StorageProfileDTO,
): UpdateStorageProfileInput {
  const next = resolved(draft);
  const input: Record<string, unknown> = {};
  if (next.name !== profile.name) input.name = next.name;
  if (next.provider !== profile.provider) input.provider = next.provider;
  if (!sameUrl(profile.endpoint, next.endpoint)) input.endpoint = next.endpoint;
  if (next.region !== profile.region) input.region = next.region;
  if (next.forcePathStyle !== profile.forcePathStyle) input.forcePathStyle = next.forcePathStyle;
  if (next.privateBucket !== profile.privateBucket) input.privateBucket = next.privateBucket;
  if (next.publicBucket !== profile.publicBucket) input.publicBucket = next.publicBucket;
  if (!sameUrl(profile.publicBaseUrl, next.publicBaseUrl)) input.publicBaseUrl = next.publicBaseUrl;
  if (draft.accessKeyId.trim()) input.accessKeyId = draft.accessKeyId.trim();
  if (draft.secretAccessKey.trim()) input.secretAccessKey = draft.secretAccessKey.trim();
  return input as UpdateStorageProfileInput;
}

export function buildCreateInput(draft: StorageDraft): CreateStorageProfileInput {
  return {
    ...resolved(draft),
    accessKeyId: draft.accessKeyId.trim(),
    secretAccessKey: draft.secretAccessKey.trim(),
  };
}

/**
 * A draft test, or null while editing with the stored credentials: the page never sees the stored
 * key id, so it cannot describe that connection to the test endpoint.
 */
export function buildTestInput(
  draft: StorageDraft,
  profile: StorageProfileDTO | null,
): TestStorageProfileInput | null {
  return profile === null || draft.accessKeyId.trim() ? buildCreateInput(draft) : null;
}

/** True when nothing but the name differs from what is stored, so the stored test says it all. */
export function onlyNameChanged(draft: StorageDraft, profile: StorageProfileDTO): boolean {
  const changes = Object.keys(buildUpdateInput(draft, profile));
  return changes.every((key) => key === 'name');
}

const BUCKET_FIELDS = new Set(['privateBucket', 'publicBucket']);
const URL_FIELDS = new Set(['endpoint', 'publicBaseUrl']);

/** The first thing wrong with the draft, in words, or null when the server can have it. */
export function validateDraft(draft: StorageDraft, profile: StorageProfileDTO | null): string | null {
  if (draft.provider === 'r2' && !/^[a-f0-9]{32}$/i.test(draft.accountId.trim())) {
    return draft.accountId.trim() ? 'Account ID 是 32 位的十六进制字符' : '「Account ID」还没填';
  }
  if (needsNewSecret(draft, profile) && !draft.secretAccessKey.trim()) {
    return profile === null ? '「Secret Access Key」还没填' : '换了地址或 Access Key ID，需要重新填写 Secret Access Key';
  }
  const input = buildCreateInput(draft);
  const parsed = CreateStorageProfileInputSchema.safeParse({
    ...input,
    // Editing may keep the stored key id and secret
    accessKeyId: input.accessKeyId || (profile ? 'stored' : ''),
    secretAccessKey: input.secretAccessKey || (profile ? 'stored' : ''),
  });
  if (parsed.success) {
    return null;
  }
  const issue = parsed.error.issues[0];
  const field = String(issue?.path[0] ?? '');
  const label = STORAGE_FIELD_LABELS[field] ?? field;
  if (issue?.code === 'too_small') {
    return `「${label}」还没填`;
  }
  if (BUCKET_FIELDS.has(field) && issue?.code !== 'custom') {
    return `「${label}」只能用 3–63 位小写字母、数字、点和连字符`;
  }
  if (URL_FIELDS.has(field)) {
    return `「${label}」要填 https:// 开头的完整地址`;
  }
  return issue?.code === 'custom' ? issue.message : `「${label}」填得不对`;
}
