import {
  StorageCheckIdSchema,
  StorageCheckReasonSchema,
  type StorageProfileDTO,
} from '@shizuku/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiClientError, apiClient, sanitizeLoggedBody } from '../lib/api';
import {
  STORAGE_CHECK_LABELS,
  STORAGE_CHECK_ORDER,
  STORAGE_REASON_COPY,
  describeStorageError,
  r2AccountId,
  r2Endpoint,
  storageDeleteBlock,
  storageKindLabel,
  storageTestFromError,
  summarizeStorageTest,
} from '../lib/storage-copy';
import {
  EMPTY_DRAFT,
  buildCreateInput,
  buildTestInput,
  buildUpdateInput,
  draftFromProfile,
  needsNewSecret,
  onlyNameChanged,
  validateDraft,
} from '../lib/storage-draft';

const HAN = /[一-鿿]/;
const SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function profile(overrides: Partial<StorageProfileDTO> = {}): StorageProfileDTO {
  return {
    id: 'sp_1',
    source: 'custom',
    kind: 's3',
    provider: 's3',
    name: '备用 S3',
    endpoint: 'https://s3.example.com',
    region: 'us-east-1',
    forcePathStyle: true,
    privateBucket: 'backup-private',
    publicBucket: 'backup-public',
    publicBaseUrl: 'https://media.example.com',
    accessKeyIdMasked: '****abcd',
    hasSecret: true,
    isActive: false,
    status: 'ready',
    mediaCount: 0,
    editable: true,
    deletable: true,
    lockedFields: [],
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('storage copy', () => {
  it('names every check the server can send, in server order', () => {
    expect(STORAGE_CHECK_ORDER).toEqual(StorageCheckIdSchema.options);
    for (const id of StorageCheckIdSchema.options) {
      expect(STORAGE_CHECK_LABELS[id]).toMatch(HAN);
    }
  });

  it('explains every failure reason in plain Chinese', () => {
    for (const reason of StorageCheckReasonSchema.options) {
      expect(STORAGE_REASON_COPY[reason], reason).toMatch(HAN);
    }
    expect(Object.keys(STORAGE_REASON_COPY).sort()).toEqual([...StorageCheckReasonSchema.options].sort());
    expect(STORAGE_REASON_COPY.ENDPOINT_BLOCKED).toBe('这个地址指向本机或内网，不能用作图床');
  });

  it('summarizes a test: failures first, a CORS warning is not a failure', () => {
    const pass = { id: 'privateWrite', status: 'pass' } as const;
    expect(summarizeStorageTest({ ok: true, durationMs: 9, checks: [pass] })).toBe('连通正常');
    expect(
      summarizeStorageTest({
        ok: true,
        durationMs: 9,
        checks: [pass, { id: 'cors', status: 'warn', reason: 'CORS_NOT_ALLOWED' }],
      }),
    ).toBe('连通正常，有 1 项提醒');
    expect(
      summarizeStorageTest({
        ok: false,
        durationMs: 9,
        checks: [{ id: 'endpoint', status: 'fail', reason: 'ENDPOINT_BLOCKED' }],
      }),
    ).toBe('有 1 项没通过');
  });

  it('reads the test out of a refused save', () => {
    const test = { ok: false, durationMs: 3, checks: [{ id: 'endpoint', status: 'fail', reason: 'ENDPOINT_BLOCKED' }] };
    const refused = new ApiClientError(422, 'STORAGE_TEST_FAILED', 'Storage connectivity test failed', { test });
    expect(storageTestFromError(refused)).toEqual(test);
    expect(storageTestFromError(new ApiClientError(409, 'CONFLICT', 'x'))).toBeNull();
    expect(describeStorageError(new ApiClientError(409, 'CONFLICT', 'x', { reason: 'NAME_TAKEN' }), '失败')).toBe(
      '已经有同名的图床了，换个名字',
    );
    expect(describeStorageError(new ApiClientError(500, 'INTERNAL_ERROR', 'boom'), '失败')).toMatch(HAN);
  });

  it('says why a row cannot be deleted', () => {
    expect(storageDeleteBlock(profile({ source: 'env', deletable: false }))).toMatch(/\.env/);
    expect(storageDeleteBlock(profile({ isActive: true, deletable: false }))).toBe('正在使用，先切到别的图床');
    expect(storageDeleteBlock(profile({ mediaCount: 7, deletable: false }))).toBe('里面还有 7 张图，不能删');
    expect(storageDeleteBlock(profile())).toBeNull();
  });

  it('labels kinds and round-trips R2 endpoints', () => {
    expect(storageKindLabel({ kind: 'local-mock', provider: null })).toBe('本地模拟存储');
    expect(storageKindLabel({ kind: 's3', provider: 'r2' })).toBe('Cloudflare R2');
    const id = '0123456789abcdef0123456789abcdef';
    expect(r2AccountId(r2Endpoint(id.toUpperCase()))).toBe(id);
    expect(r2AccountId('http://127.0.0.1:4192')).toBeNull();
  });
});

describe('storage drafts', () => {
  it('fills in R2 the only way R2 works', () => {
    const input = buildCreateInput({
      ...EMPTY_DRAFT,
      provider: 'r2',
      name: 'R2',
      accountId: '0123456789abcdef0123456789abcdef',
      region: 'ignored',
      forcePathStyle: false,
    });
    expect(input).toMatchObject({
      endpoint: 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com',
      region: 'auto',
      forcePathStyle: true,
    });
  });

  it('edits send only what changed, and keep the stored secret unless the address or key id changes', () => {
    const saved = profile({ mediaCount: 3 });
    const draft = { ...draftFromProfile(saved), name: '改名了' };
    expect(draft.secretAccessKey).toBe('');
    expect(buildUpdateInput(draft, saved)).toEqual({ name: '改名了' });
    expect(onlyNameChanged(draft, saved)).toBe(true);
    expect(needsNewSecret(draft, saved)).toBe(false);
    expect(validateDraft(draft, saved)).toBeNull();
    expect(buildTestInput(draft, saved)).toBeNull();

    const moved = { ...draft, endpoint: 'https://s3.elsewhere.com' };
    expect(needsNewSecret(moved, saved)).toBe(true);
    expect(validateDraft(moved, saved)).toMatch(/Secret Access Key/);
    expect(needsNewSecret({ ...draft, accessKeyId: 'AKIANEW' }, saved)).toBe(true);
    expect(needsNewSecret(draft, profile({ status: 'locked' }))).toBe(true);
  });

  it('catches bad input before it reaches the server', () => {
    const base = { ...EMPTY_DRAFT, provider: 's3' as const, name: 'S3', endpoint: 'https://s3.example.com', accessKeyId: 'AK', secretAccessKey: 'SK', privateBucket: 'a-private', publicBucket: 'a-public', publicBaseUrl: 'https://m.example.com' };
    expect(validateDraft(base, null)).toBeNull();
    expect(validateDraft({ ...base, name: ' ' }, null)).toBe('「名称」还没填');
    expect(validateDraft({ ...base, privateBucket: 'Bad_Bucket' }, null)).toMatch(/^「私有桶」只能用/);
    expect(validateDraft({ ...base, publicBucket: 'a-private' }, null)).toBe('私有桶和公开桶必须是两个不同的桶');
    expect(validateDraft({ ...base, publicBaseUrl: 'media.example.com' }, null)).toMatch(/^「公开域名」/);
    expect(validateDraft({ ...base, provider: 'r2', accountId: 'nope' }, null)).toMatch(/32 位/);
    // An SSRF address is well-formed: only the server can tell, and the dialog shows its answer
    expect(validateDraft({ ...base, endpoint: 'http://169.254.169.254' }, null)).toBeNull();
  });
});

describe('dev API log', () => {
  it('masks passwords and storage secrets', () => {
    expect(sanitizeLoggedBody({ password: 'hunter2', name: 'x' })).toEqual({ password: '[REDACTED]', name: 'x' });
    expect(sanitizeLoggedBody({ secretAccessKey: SECRET, accessKeyId: 'AK' })).toEqual({
      secretAccessKey: '[REDACTED]',
      accessKeyId: 'AK',
    });
    expect(sanitizeLoggedBody(['a'])).toEqual(['a']);
  });

  it('never prints a storage secret while saving a profile', async () => {
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_SILENT_API_LOG', '0');
    const logged: unknown[] = [];
    vi.spyOn(console, 'debug').mockImplementation((...args: unknown[]) => {
      logged.push(args);
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { code: 'CONFLICT', message: 'taken', details: { reason: 'NAME_TAKEN' } } }), {
          status: 409,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    await expect(
      apiClient.library.storage.update('sp_1', { secretAccessKey: SECRET }),
    ).rejects.toBeInstanceOf(ApiClientError);
    expect(logged.length).toBe(1);
    expect(JSON.stringify(logged)).not.toContain(SECRET);
    expect(JSON.stringify(logged)).toContain('[REDACTED]');
  });
});
