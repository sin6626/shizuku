import {
  ENV_STORAGE_PROFILE_ID,
  LOCKED_STORAGE_FIELDS,
  MAX_STORAGE_PROFILES,
  StorageProfileActivateResponseSchema,
  StorageProfileDTOSchema,
  StorageProfileDeleteResponseSchema,
  StorageProfileMutationResponseSchema,
  StorageProfilesListResponseSchema,
  type ApiErrorCode,
  type CreateStorageProfileInput,
  type LockedStorageField,
  type StorageProfileActivateResponse,
  type StorageProfileDTO,
  type StorageProfileDeleteResponse,
  type StorageProfileMutationResponse,
  type StorageProfilesListResponse,
  type StorageProvider,
  type StorageTestResult,
  type TestStorageProfileInput,
  type UpdateStorageProfileInput,
} from '@shizuku/shared';
import { ulid } from 'ulid';

import type { SqliteClient } from '../db/connection.js';
import { SerialTaskQueue } from '../media/serial-queue.js';
import {
  createGuardedHttpAgents,
  validateAndNormalizeStorageUrl,
  type DnsLookupAllFn,
} from './endpoint-guard.js';
import { LocalS3MockAdapter } from './local-mock.js';
import {
  PROBE_CONNECT_TIMEOUT_MS,
  PROBE_REQUEST_TIMEOUT_MS,
  buildEndpointFailedProbeResult,
  runStorageProbe,
  type ProbeHttpRequestFn,
} from './probe.js';
import { R2StorageAdapter } from './r2.js';
import { ENV_PROFILE_ID, type StorageRegistry } from './registry.js';
import { maskAccessKeyId, openSecret, sealSecret } from './secret-box.js';
import type { StorageAdapter } from './types.js';

export class StorageProfileHttpError extends Error {
  readonly status: 400 | 404 | 409 | 422;
  readonly code: ApiErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    status: 400 | 404 | 409 | 422,
    code: ApiErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'StorageProfileHttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface StorageProfilesServiceDeps {
  readonly sqlite: SqliteClient;
  readonly registry: StorageRegistry;
  readonly secretKeys: readonly Buffer[];
  readonly siteBaseUrl: string;
  readonly allowPrivateEndpoints: boolean;
  readonly dnsLookup?: DnsLookupAllFn;
  readonly probeHttpRequest?: ProbeHttpRequestFn;
  readonly serialQueue?: SerialTaskQueue;
  readonly now?: () => number;
}

interface StorageProfileDbRow {
  readonly id: string;
  readonly name: string;
  readonly provider: StorageProvider;
  readonly endpoint: string;
  readonly region: string;
  readonly force_path_style: number;
  readonly access_key_id: string;
  readonly secret_ciphertext: string;
  readonly private_bucket: string;
  readonly public_bucket: string;
  readonly public_base_url: string;
  readonly is_active: number;
  readonly created_at: number;
  readonly updated_at: number;
}

interface ProbeCandidate {
  readonly endpoint: string;
  readonly region: string;
  readonly forcePathStyle: boolean;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly privateBucket: string;
  readonly publicBucket: string;
  readonly publicBaseUrl: string;
}

function isSqliteConstraintError(err: unknown, pattern: RegExp): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const rec = err as { readonly code?: unknown; readonly message?: unknown };
  return (
    (typeof rec.code === 'string' && pattern.test(rec.code)) ||
    (typeof rec.message === 'string' && pattern.test(rec.message))
  );
}

function normalizeUrlForCompare(raw: string): string {
  const trimmed = raw.trim();
  try {
    const parsed = new URL(trimmed);
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${pathname}`;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

function inferEnvStoragePublicBaseUrl(adapter: StorageAdapter): string {
  const sample = adapter.getPublicUrl('__probe_base__');
  const suffix = '/__probe_base__';
  return sample.endsWith(suffix) ? sample.slice(0, -suffix.length) : sample;
}

export class StorageProfilesService {
  private readonly sqlite: SqliteClient;
  private readonly registry: StorageRegistry;
  private readonly secretKeys: readonly Buffer[];
  private readonly siteBaseUrl: string;
  private readonly allowPrivateEndpoints: boolean;
  private readonly dnsLookup?: DnsLookupAllFn;
  private readonly probeHttpRequest?: ProbeHttpRequestFn;
  private readonly queue: SerialTaskQueue;
  private readonly now: () => number;

  constructor(deps: StorageProfilesServiceDeps) {
    this.sqlite = deps.sqlite;
    this.registry = deps.registry;
    this.secretKeys = deps.secretKeys;
    this.siteBaseUrl = deps.siteBaseUrl;
    this.allowPrivateEndpoints = deps.allowPrivateEndpoints;
    this.dnsLookup = deps.dnsLookup;
    this.probeHttpRequest = deps.probeHttpRequest;
    this.queue = deps.serialQueue ?? new SerialTaskQueue();
    this.now = deps.now ?? (() => Date.now());
  }

  private getProfileRowById(id: string): StorageProfileDbRow | null {
    const row = this.sqlite
      .prepare<[string], StorageProfileDbRow>(
        `SELECT
          id, name, provider, endpoint, region, force_path_style,
          access_key_id, secret_ciphertext, private_bucket, public_bucket,
          public_base_url, is_active, created_at, updated_at
         FROM storage_profiles
         WHERE id = ?`,
      )
      .get(id);
    return row ?? null;
  }

  private countMediaForProfile(ref: string | null): number {
    if (ref === null) {
      return (
        this.sqlite
          .prepare<[], { readonly cnt: number }>(
            'SELECT COUNT(*) AS cnt FROM media WHERE storage_profile_id IS NULL',
          )
          .get()?.cnt ?? 0
      );
    }
    return (
      this.sqlite
        .prepare<[string], { readonly cnt: number }>(
          'SELECT COUNT(*) AS cnt FROM media WHERE storage_profile_id = ?',
        )
        .get(ref)?.cnt ?? 0
    );
  }

  private countActiveUploadsForProfile(profileId: string, nowMs: number): number {
    return (
      this.sqlite
        .prepare<[string, number], { readonly cnt: number }>(
          'SELECT COUNT(*) AS cnt FROM uploads WHERE storage_profile_id = ? AND expires_at > ?',
        )
        .get(profileId, nowMs)?.cnt ?? 0
    );
  }

  private buildEnvProfileDTO(isActive: boolean): StorageProfileDTO {
    const envAdapter = this.registry.forProfile(null);
    const mediaCount = this.countMediaForProfile(null);

    if (envAdapter instanceof R2StorageAdapter) {
      const meta = envAdapter.getMetadata();
      return StorageProfileDTOSchema.parse({
        id: ENV_STORAGE_PROFILE_ID,
        source: 'env',
        kind: 's3',
        provider: 'r2',
        name: 'Shizuku R2',
        endpoint: meta.endpoint,
        region: meta.region,
        forcePathStyle: meta.forcePathStyle,
        privateBucket: meta.privateBucket,
        publicBucket: meta.publicBucket,
        publicBaseUrl: meta.publicBaseUrl,
        accessKeyIdMasked: meta.accessKeyIdMasked,
        hasSecret: true,
        isActive,
        status: 'ready',
        mediaCount,
        editable: false,
        deletable: false,
        lockedFields: [],
        createdAt: null,
        updatedAt: null,
      });
    }

    const isLocalMock = envAdapter instanceof LocalS3MockAdapter;
    return StorageProfileDTOSchema.parse({
      id: ENV_STORAGE_PROFILE_ID,
      source: 'env',
      kind: isLocalMock ? 'local-mock' : 's3',
      provider: null,
      name: isLocalMock ? '本地模拟存储' : 'Environment Storage',
      endpoint: null,
      region: null,
      forcePathStyle: null,
      privateBucket: null,
      publicBucket: null,
      publicBaseUrl: inferEnvStoragePublicBaseUrl(envAdapter),
      accessKeyIdMasked: null,
      hasSecret: false,
      isActive,
      status: 'ready',
      mediaCount,
      editable: false,
      deletable: false,
      lockedFields: [],
      createdAt: null,
      updatedAt: null,
    });
  }

  private buildCustomProfileDTO(row: StorageProfileDbRow, nowMs: number): StorageProfileDTO {
    const mediaCount = this.countMediaForProfile(row.id);
    const activeUploads = this.countActiveUploadsForProfile(row.id, nowMs);
    const isActive = row.is_active === 1;
    const isInUse = mediaCount > 0 || activeUploads > 0;

    return StorageProfileDTOSchema.parse({
      id: row.id,
      source: 'custom',
      kind: 's3',
      provider: row.provider,
      name: row.name,
      endpoint: row.endpoint,
      region: row.region,
      forcePathStyle: row.force_path_style === 1,
      privateBucket: row.private_bucket,
      publicBucket: row.public_bucket,
      publicBaseUrl: row.public_base_url,
      accessKeyIdMasked: maskAccessKeyId(row.access_key_id),
      hasSecret: true,
      isActive,
      status: this.registry.statusOf(row.id),
      mediaCount,
      editable: true,
      deletable: !isActive && mediaCount === 0,
      lockedFields: isInUse ? [...LOCKED_STORAGE_FIELDS] : [],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  listProfiles(): StorageProfilesListResponse {
    const nowMs = this.now();
    const rows = this.sqlite
      .prepare<[], StorageProfileDbRow>(
        `SELECT
          id, name, provider, endpoint, region, force_path_style,
          access_key_id, secret_ciphertext, private_bucket, public_bucket,
          public_base_url, is_active, created_at, updated_at
         FROM storage_profiles
         ORDER BY created_at ASC, id ASC`,
      )
      .all();

    const activeCustomRow = rows.find((row) => row.is_active === 1);
    const activeId = activeCustomRow ? activeCustomRow.id : ENV_PROFILE_ID;
    const envDto = this.buildEnvProfileDTO(activeId === ENV_PROFILE_ID);
    const customDtos = rows.map((row) => this.buildCustomProfileDTO(row, nowMs));

    return StorageProfilesListResponseSchema.parse({
      items: [envDto, ...customDtos],
      activeId,
    });
  }

  private async probeCustomCandidate(
    candidate: ProbeCandidate,
  ): Promise<{
    readonly test: StorageTestResult;
    readonly normalizedEndpoint: string | null;
    readonly normalizedPublicBaseUrl: string | null;
  }> {
    const startedAt = this.now();
    const endpointCheck = validateAndNormalizeStorageUrl(candidate.endpoint, {
      allowPrivate: this.allowPrivateEndpoints,
    });
    if (!endpointCheck.ok) {
      return {
        test: buildEndpointFailedProbeResult(endpointCheck.reason, this.now() - startedAt),
        normalizedEndpoint: null,
        normalizedPublicBaseUrl: null,
      };
    }

    const publicBaseCheck = validateAndNormalizeStorageUrl(candidate.publicBaseUrl, {
      allowPrivate: this.allowPrivateEndpoints,
    });
    if (!publicBaseCheck.ok) {
      return {
        test: buildEndpointFailedProbeResult(publicBaseCheck.reason, this.now() - startedAt),
        normalizedEndpoint: endpointCheck.normalizedUrl,
        normalizedPublicBaseUrl: null,
      };
    }

    const agents = createGuardedHttpAgents({
      allowPrivate: this.allowPrivateEndpoints,
      dnsLookup: this.dnsLookup,
      keepAlive: false,
      timeoutMs: PROBE_REQUEST_TIMEOUT_MS,
    });

    const adapter = new R2StorageAdapter({
      endpoint: endpointCheck.normalizedUrl,
      region: candidate.region,
      accessKeyId: candidate.accessKeyId,
      secretAccessKey: candidate.secretAccessKey,
      privateBucket: candidate.privateBucket,
      publicBucket: candidate.publicBucket,
      publicBaseUrl: publicBaseCheck.normalizedUrl,
      forcePathStyle: candidate.forcePathStyle,
      maxAttempts: 1,
      requestHandler: {
        connectionTimeout: PROBE_CONNECT_TIMEOUT_MS,
        requestTimeout: PROBE_REQUEST_TIMEOUT_MS,
        throwOnRequestTimeout: true,
        httpAgent: agents.httpAgent,
        httpsAgent: agents.httpsAgent,
      },
    });

    try {
      const test = await runStorageProbe({
        adapter,
        siteBaseUrl: this.siteBaseUrl,
        custom: {
          endpoint: endpointCheck.normalizedUrl,
          publicBaseUrl: publicBaseCheck.normalizedUrl,
          allowPrivateEndpoints: this.allowPrivateEndpoints,
          dnsLookup: this.dnsLookup,
        },
        httpRequest: this.probeHttpRequest,
        now: this.now,
      });

      return {
        test,
        normalizedEndpoint: endpointCheck.normalizedUrl,
        normalizedPublicBaseUrl: publicBaseCheck.normalizedUrl,
      };
    } finally {
      adapter.destroy();
      agents.destroy();
    }
  }

  testDraft(input: TestStorageProfileInput): Promise<StorageTestResult> {
    return this.queue.enqueue(async () => {
      let secretAccessKey = input.secretAccessKey;

      if (secretAccessKey === undefined) {
        const baseId = input.baseProfileId;
        if (!baseId || baseId === ENV_PROFILE_ID) {
          throw new StorageProfileHttpError(
            400,
            'VALIDATION_ERROR',
            'Secret Access Key is required',
          );
        }

        const baseRow = this.getProfileRowById(baseId);
        if (baseRow === null) {
          throw new StorageProfileHttpError(404, 'NOT_FOUND', 'Base storage profile not found');
        }

        if (
          normalizeUrlForCompare(input.endpoint) !== normalizeUrlForCompare(baseRow.endpoint) ||
          input.accessKeyId !== baseRow.access_key_id
        ) {
          throw new StorageProfileHttpError(
            400,
            'VALIDATION_ERROR',
            'Secret Access Key must be re-entered when endpoint or Access Key ID changes',
          );
        }

        const opened = openSecret(this.secretKeys, baseRow.id, baseRow.secret_ciphertext);
        if (!opened.ok) {
          throw new StorageProfileHttpError(
            409,
            'CONFLICT',
            'Stored secret cannot be decrypted; enter a new Secret Access Key',
            { reason: 'LOCKED' },
          );
        }
        secretAccessKey = opened.plaintext;
      }

      const { test } = await this.probeCustomCandidate({
        endpoint: input.endpoint,
        region: input.region,
        forcePathStyle: input.forcePathStyle,
        accessKeyId: input.accessKeyId,
        secretAccessKey,
        privateBucket: input.privateBucket,
        publicBucket: input.publicBucket,
        publicBaseUrl: input.publicBaseUrl,
      });
      return test;
    });
  }

  testSavedProfile(id: string): Promise<StorageTestResult> {
    return this.queue.enqueue(async () => {
      if (id === ENV_PROFILE_ID) {
        const envAdapter = this.registry.forProfile(null);
        return runStorageProbe({
          adapter: envAdapter,
          siteBaseUrl: this.siteBaseUrl,
          httpRequest: this.probeHttpRequest,
          now: this.now,
        });
      }

      const row = this.getProfileRowById(id);
      if (row === null) {
        throw new StorageProfileHttpError(404, 'NOT_FOUND', 'Storage profile not found');
      }

      const opened = openSecret(this.secretKeys, row.id, row.secret_ciphertext);
      if (!opened.ok) {
        throw new StorageProfileHttpError(
          409,
          'CONFLICT',
          'Storage profile secret cannot be decrypted',
          { reason: 'LOCKED' },
        );
      }

      const { test } = await this.probeCustomCandidate({
        endpoint: row.endpoint,
        region: row.region,
        forcePathStyle: row.force_path_style === 1,
        accessKeyId: row.access_key_id,
        secretAccessKey: opened.plaintext,
        privateBucket: row.private_bucket,
        publicBucket: row.public_bucket,
        publicBaseUrl: row.public_base_url,
      });
      return test;
    });
  }

  createProfile(input: CreateStorageProfileInput): Promise<StorageProfileMutationResponse> {
    return this.queue.enqueue(async () => {
      const existingCount =
        this.sqlite
          .prepare<[], { readonly cnt: number }>('SELECT COUNT(*) AS cnt FROM storage_profiles')
          .get()?.cnt ?? 0;
      if (existingCount >= MAX_STORAGE_PROFILES) {
        throw new StorageProfileHttpError(
          409,
          'CONFLICT',
          `Maximum of ${MAX_STORAGE_PROFILES} custom storage profiles reached`,
          { reason: 'LIMIT_REACHED' },
        );
      }

      const dupName = this.sqlite
        .prepare<[string], { readonly id: string }>('SELECT id FROM storage_profiles WHERE name = ?')
        .get(input.name);
      if (dupName !== undefined) {
        throw new StorageProfileHttpError(
          409,
          'CONFLICT',
          `Storage profile name "${input.name}" already exists`,
          { reason: 'NAME_TAKEN' },
        );
      }

      const probed = await this.probeCustomCandidate({
        endpoint: input.endpoint,
        region: input.region,
        forcePathStyle: input.forcePathStyle,
        accessKeyId: input.accessKeyId,
        secretAccessKey: input.secretAccessKey,
        privateBucket: input.privateBucket,
        publicBucket: input.publicBucket,
        publicBaseUrl: input.publicBaseUrl,
      });
      if (!probed.test.ok || !probed.normalizedEndpoint || !probed.normalizedPublicBaseUrl) {
        throw new StorageProfileHttpError(
          422,
          'STORAGE_TEST_FAILED',
          'Storage connectivity test failed',
          { test: probed.test },
        );
      }

      const primaryKey = this.secretKeys[0];
      if (!primaryKey) {
        throw new Error('Storage encryption key is not configured');
      }

      const nowMs = this.now();
      const id = ulid(nowMs);
      const ciphertext = sealSecret(primaryKey, id, input.secretAccessKey);

      try {
        this.sqlite.transaction(() => {
          const countInTx =
            this.sqlite
              .prepare<[], { readonly cnt: number }>('SELECT COUNT(*) AS cnt FROM storage_profiles')
              .get()?.cnt ?? 0;
          if (countInTx >= MAX_STORAGE_PROFILES) {
            throw new StorageProfileHttpError(
              409,
              'CONFLICT',
              `Maximum of ${MAX_STORAGE_PROFILES} custom storage profiles reached`,
              { reason: 'LIMIT_REACHED' },
            );
          }

          this.sqlite
            .prepare(
              `INSERT INTO storage_profiles (
                id, name, provider, endpoint, region, force_path_style,
                access_key_id, secret_ciphertext, private_bucket, public_bucket,
                public_base_url, is_active, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
            )
            .run(
              id,
              input.name,
              input.provider,
              probed.normalizedEndpoint,
              input.region,
              input.forcePathStyle ? 1 : 0,
              input.accessKeyId,
              ciphertext,
              input.privateBucket,
              input.publicBucket,
              probed.normalizedPublicBaseUrl,
              nowMs,
              nowMs,
            );
        })();
      } catch (err) {
        if (err instanceof StorageProfileHttpError) {
          throw err;
        }
        if (isSqliteConstraintError(err, /UNIQUE/i)) {
          throw new StorageProfileHttpError(
            409,
            'CONFLICT',
            `Storage profile name "${input.name}" already exists`,
            { reason: 'NAME_TAKEN' },
          );
        }
        throw err;
      }

      this.registry.reload();
      const createdRow = this.getProfileRowById(id);
      if (createdRow === null) {
        throw new Error(`Created storage profile ${id} could not be reloaded`);
      }

      return StorageProfileMutationResponseSchema.parse({
        profile: this.buildCustomProfileDTO(createdRow, this.now()),
        test: probed.test,
      });
    });
  }

  updateProfile(
    id: string,
    input: UpdateStorageProfileInput,
  ): Promise<StorageProfileMutationResponse> {
    return this.queue.enqueue(async () => {
      if (id === ENV_PROFILE_ID) {
        throw new StorageProfileHttpError(
          409,
          'CONFLICT',
          'Built-in environment storage profile is read-only',
          { reason: 'ENV_READONLY' },
        );
      }

      const existing = this.getProfileRowById(id);
      if (existing === null) {
        throw new StorageProfileHttpError(404, 'NOT_FOUND', 'Storage profile not found');
      }

      const nowMs = this.now();
      const nextName = input.name ?? existing.name;
      const nextProvider = input.provider ?? existing.provider;
      const nextEndpointRaw = input.endpoint ?? existing.endpoint;
      const nextRegion = input.region ?? existing.region;
      const nextForcePathStyle = input.forcePathStyle ?? existing.force_path_style === 1;
      const nextAccessKeyId = input.accessKeyId ?? existing.access_key_id;
      const nextPrivateBucket = input.privateBucket ?? existing.private_bucket;
      const nextPublicBucket = input.publicBucket ?? existing.public_bucket;
      const nextPublicBaseUrlRaw = input.publicBaseUrl ?? existing.public_base_url;

      if (nextPrivateBucket === nextPublicBucket) {
        throw new StorageProfileHttpError(
          400,
          'VALIDATION_ERROR',
          'Private bucket and public bucket must be distinct',
        );
      }

      const endpointChanged =
        normalizeUrlForCompare(nextEndpointRaw) !== normalizeUrlForCompare(existing.endpoint);
      const accessKeyChanged = nextAccessKeyId !== existing.access_key_id;

      const mediaCount = this.countMediaForProfile(id);
      const activeUploads = this.countActiveUploadsForProfile(id, nowMs);
      if (mediaCount > 0 || activeUploads > 0) {
        const changedLocked: LockedStorageField[] = [];
        if (endpointChanged) changedLocked.push('endpoint');
        if (nextPrivateBucket !== existing.private_bucket) changedLocked.push('privateBucket');
        if (nextPublicBucket !== existing.public_bucket) changedLocked.push('publicBucket');
        if (nextForcePathStyle !== (existing.force_path_style === 1)) {
          changedLocked.push('forcePathStyle');
        }

        if (changedLocked.length > 0) {
          throw new StorageProfileHttpError(
            409,
            'CONFLICT',
            'Locked storage fields cannot be modified while media or active uploads reference this profile',
            { reason: 'IN_USE', lockedFields: changedLocked, mediaCount },
          );
        }
      }

      if ((endpointChanged || accessKeyChanged) && input.secretAccessKey === undefined) {
        throw new StorageProfileHttpError(
          400,
          'VALIDATION_ERROR',
          'Secret Access Key must be provided when endpoint or Access Key ID changes',
        );
      }

      let secretPlaintext = input.secretAccessKey;
      let shouldReencrypt = input.secretAccessKey !== undefined;
      if (secretPlaintext === undefined) {
        const opened = openSecret(this.secretKeys, existing.id, existing.secret_ciphertext);
        if (!opened.ok) {
          throw new StorageProfileHttpError(
            400,
            'VALIDATION_ERROR',
            'Stored secret cannot be decrypted; please enter a new Secret Access Key',
          );
        }
        secretPlaintext = opened.plaintext;
        if (opened.usedFallback) {
          shouldReencrypt = true;
        }
      }

      if (nextName !== existing.name) {
        const dupName = this.sqlite
          .prepare<[string, string], { readonly id: string }>(
            'SELECT id FROM storage_profiles WHERE name = ? AND id <> ?',
          )
          .get(nextName, id);
        if (dupName !== undefined) {
          throw new StorageProfileHttpError(
            409,
            'CONFLICT',
            `Storage profile name "${nextName}" already exists`,
            { reason: 'NAME_TAKEN' },
          );
        }
      }

      const probed = await this.probeCustomCandidate({
        endpoint: nextEndpointRaw,
        region: nextRegion,
        forcePathStyle: nextForcePathStyle,
        accessKeyId: nextAccessKeyId,
        secretAccessKey: secretPlaintext,
        privateBucket: nextPrivateBucket,
        publicBucket: nextPublicBucket,
        publicBaseUrl: nextPublicBaseUrlRaw,
      });
      if (!probed.test.ok || !probed.normalizedEndpoint || !probed.normalizedPublicBaseUrl) {
        throw new StorageProfileHttpError(
          422,
          'STORAGE_TEST_FAILED',
          'Storage connectivity test failed',
          { test: probed.test },
        );
      }

      const primaryKey = this.secretKeys[0];
      if (!primaryKey) {
        throw new Error('Storage encryption key is not configured');
      }

      const nextCiphertext = shouldReencrypt
        ? sealSecret(primaryKey, id, secretPlaintext)
        : existing.secret_ciphertext;
      const updatedAt = Math.max(this.now(), existing.updated_at + 1);

      try {
        this.sqlite
          .prepare(
            `UPDATE storage_profiles
             SET name = ?,
                 provider = ?,
                 endpoint = ?,
                 region = ?,
                 force_path_style = ?,
                 access_key_id = ?,
                 secret_ciphertext = ?,
                 private_bucket = ?,
                 public_bucket = ?,
                 public_base_url = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(
            nextName,
            nextProvider,
            probed.normalizedEndpoint,
            nextRegion,
            nextForcePathStyle ? 1 : 0,
            nextAccessKeyId,
            nextCiphertext,
            nextPrivateBucket,
            nextPublicBucket,
            probed.normalizedPublicBaseUrl,
            updatedAt,
            id,
          );
      } catch (err) {
        if (isSqliteConstraintError(err, /UNIQUE/i)) {
          throw new StorageProfileHttpError(
            409,
            'CONFLICT',
            `Storage profile name "${nextName}" already exists`,
            { reason: 'NAME_TAKEN' },
          );
        }
        throw err;
      }

      this.registry.reload();
      const updatedRow = this.getProfileRowById(id);
      if (updatedRow === null) {
        throw new Error(`Updated storage profile ${id} could not be reloaded`);
      }

      return StorageProfileMutationResponseSchema.parse({
        profile: this.buildCustomProfileDTO(updatedRow, this.now()),
        test: probed.test,
      });
    });
  }

  deleteProfile(id: string): Promise<StorageProfileDeleteResponse> {
    return this.queue.enqueue(async () => {
      if (id === ENV_PROFILE_ID) {
        throw new StorageProfileHttpError(
          409,
          'CONFLICT',
          'Built-in environment storage profile cannot be deleted',
          { reason: 'ENV_READONLY' },
        );
      }

      const nowMs = this.now();
      try {
        this.sqlite.transaction(() => {
          const row = this.getProfileRowById(id);
          if (row === null) {
            throw new StorageProfileHttpError(404, 'NOT_FOUND', 'Storage profile not found');
          }
          if (row.is_active === 1) {
            throw new StorageProfileHttpError(
              409,
              'CONFLICT',
              'Cannot delete the currently active storage profile',
              { reason: 'ACTIVE' },
            );
          }

          const mediaCount = this.countMediaForProfile(id);
          if (mediaCount > 0) {
            throw new StorageProfileHttpError(
              409,
              'CONFLICT',
              'Cannot delete a storage profile that still contains media items',
              { reason: 'IN_USE', mediaCount },
            );
          }

          // Clear expired upload sessions first so stale uploads do not block deletion.
          this.sqlite
            .prepare('DELETE FROM uploads WHERE storage_profile_id = ? AND expires_at <= ?')
            .run(id, nowMs);

          const remainingUploads = this.countActiveUploadsForProfile(id, nowMs);
          if (remainingUploads > 0) {
            throw new StorageProfileHttpError(
              409,
              'CONFLICT',
              'Cannot delete a storage profile with active in-flight uploads',
              { reason: 'IN_USE', mediaCount: 0, activeUploadsCount: remainingUploads },
            );
          }

          this.sqlite.prepare('DELETE FROM storage_profiles WHERE id = ?').run(id);
        })();
      } catch (err) {
        if (err instanceof StorageProfileHttpError) {
          throw err;
        }
        if (isSqliteConstraintError(err, /FOREIGN KEY/i)) {
          throw new StorageProfileHttpError(
            409,
            'CONFLICT',
            'Storage profile is still referenced by media or uploads',
            { reason: 'IN_USE', mediaCount: this.countMediaForProfile(id) },
          );
        }
        throw err;
      }

      this.registry.reload();
      return StorageProfileDeleteResponseSchema.parse({ id, deleted: true });
    });
  }

  activateProfile(id: string): Promise<StorageProfileActivateResponse> {
    return this.queue.enqueue(async () => {
      if (id === ENV_PROFILE_ID) {
        const test = await runStorageProbe({
          adapter: this.registry.forProfile(null),
          siteBaseUrl: this.siteBaseUrl,
          httpRequest: this.probeHttpRequest,
          now: this.now,
        });
        if (!test.ok) {
          throw new StorageProfileHttpError(
            422,
            'STORAGE_TEST_FAILED',
            'Environment storage connectivity test failed',
            { test },
          );
        }

        this.sqlite.transaction(() => {
          this.sqlite.prepare('UPDATE storage_profiles SET is_active = 0 WHERE is_active = 1').run();
        })();
        this.registry.reload();

        return StorageProfileActivateResponseSchema.parse({
          activeId: ENV_PROFILE_ID,
          test,
        });
      }

      const row = this.getProfileRowById(id);
      if (row === null) {
        throw new StorageProfileHttpError(404, 'NOT_FOUND', 'Storage profile not found');
      }

      const opened = openSecret(this.secretKeys, row.id, row.secret_ciphertext);
      if (!opened.ok) {
        throw new StorageProfileHttpError(
          409,
          'CONFLICT',
          'Locked storage profile cannot be activated until its secret is re-entered',
          { reason: 'LOCKED' },
        );
      }

      const probed = await this.probeCustomCandidate({
        endpoint: row.endpoint,
        region: row.region,
        forcePathStyle: row.force_path_style === 1,
        accessKeyId: row.access_key_id,
        secretAccessKey: opened.plaintext,
        privateBucket: row.private_bucket,
        publicBucket: row.public_bucket,
        publicBaseUrl: row.public_base_url,
      });
      if (!probed.test.ok) {
        throw new StorageProfileHttpError(
          422,
          'STORAGE_TEST_FAILED',
          'Storage connectivity test failed',
          { test: probed.test },
        );
      }

      this.sqlite.transaction(() => {
        this.sqlite.prepare('UPDATE storage_profiles SET is_active = 0 WHERE is_active = 1').run();
        const updated = this.sqlite
          .prepare('UPDATE storage_profiles SET is_active = 1 WHERE id = ?')
          .run(id);
        if (updated.changes === 0) {
          throw new StorageProfileHttpError(404, 'NOT_FOUND', 'Storage profile not found');
        }
      })();

      this.registry.reload();

      return StorageProfileActivateResponseSchema.parse({
        activeId: id,
        test: probed.test,
      });
    });
  }
}
