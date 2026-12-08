import { ENV_STORAGE_PROFILE_ID, type StorageProvider } from '@shizuku/shared';

import type { SqliteClient } from '../db/connection.js';
import { createGuardedHttpAgents, type DnsLookupAllFn } from './endpoint-guard.js';
import { R2StorageAdapter } from './r2.js';
import { openSecret, sealSecret } from './secret-box.js';
import {
  joinPublicBaseUrl,
  type CopyToPublicOptions,
  type HeadObjectResult,
  type ObjectStreamResult,
  type PresignGetParams,
  type PresignPutParams,
  type StorageAdapter,
  type StorageBucket,
} from './types.js';

export const ENV_PROFILE_ID = ENV_STORAGE_PROFILE_ID;

/** Database column value: `null` means the built-in `.env` storage profile. */
export type StorageProfileRef = string | null;

export class StorageProfileUnavailableError extends Error {
  readonly profileId: string;

  constructor(profileId: string, message = `Storage profile "${profileId}" is unavailable`) {
    super(message);
    this.name = 'StorageProfileUnavailableError';
    this.profileId = profileId;
  }
}

export interface DecryptedStorageProfile {
  readonly id: string;
  readonly name: string;
  readonly provider: StorageProvider;
  readonly endpoint: string;
  readonly region: string;
  readonly forcePathStyle: boolean;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly privateBucket: string;
  readonly publicBucket: string;
  readonly publicBaseUrl: string;
  readonly isActive: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface StorageRouter {
  /** Adapter for an existing media row or upload session. Throws StorageProfileUnavailableError if missing. */
  forProfile(ref: StorageProfileRef): StorageAdapter;
  /** Target profile and adapter for newly initialized uploads. */
  active(): { readonly ref: StorageProfileRef; readonly adapter: StorageAdapter };
}

/**
 * Placeholder adapter for a custom profile whose stored secret ciphertext cannot be decrypted.
 * Public URL generation keeps working (public gallery only needs publicBaseUrl), while all
 * authenticated / mutating operations fail closed with StorageProfileUnavailableError.
 */
export class LockedStorageAdapter implements StorageAdapter {
  readonly profileId: string;
  private readonly publicBaseUrl: string;

  constructor(profileId: string, publicBaseUrl: string) {
    this.profileId = profileId;
    this.publicBaseUrl = publicBaseUrl;
  }

  private unavailable(): never {
    throw new StorageProfileUnavailableError(
      this.profileId,
      `Storage profile "${this.profileId}" is locked because its secret cannot be decrypted`,
    );
  }

  async createPresignedPutUrl(_params: PresignPutParams): Promise<string> {
    this.unavailable();
  }

  async createPresignedGetUrl(_params: PresignGetParams): Promise<string> {
    this.unavailable();
  }

  async getObjectStream(_bucket: StorageBucket, _key: string): Promise<ObjectStreamResult> {
    this.unavailable();
  }

  async getObjectBuffer(
    _bucket: StorageBucket,
    _key: string,
    _maxBytes?: number,
  ): Promise<Buffer> {
    this.unavailable();
  }

  async putObject(
    _bucket: StorageBucket,
    _key: string,
    _body: Buffer | Uint8Array,
    _contentType: string,
    _cacheControl?: string,
  ): Promise<void> {
    this.unavailable();
  }

  async copyPrivateToPublic(
    _sourceKey: string,
    _targetKey: string,
    _options?: CopyToPublicOptions,
  ): Promise<void> {
    this.unavailable();
  }

  async deleteObject(_bucket: StorageBucket, _key: string): Promise<void> {
    this.unavailable();
  }

  async deleteObjects(_bucket: StorageBucket, _keys: readonly string[]): Promise<void> {
    this.unavailable();
  }

  async headObject(_bucket: StorageBucket, _key: string): Promise<HeadObjectResult> {
    this.unavailable();
  }

  getPublicUrl(key: string): string {
    return joinPublicBaseUrl(this.publicBaseUrl, key);
  }
}

interface StorageProfileRow {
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

interface CachedProfileEntry {
  readonly status: 'ready' | 'locked';
  readonly updatedAt: number;
  readonly secretCiphertext: string;
  readonly adapter: StorageAdapter;
}

export interface StorageRegistryDeps {
  readonly sqlite: SqliteClient;
  readonly envAdapter: StorageAdapter;
  readonly secretKeys: readonly Buffer[];
  readonly createAdapter: (profile: DecryptedStorageProfile) => StorageAdapter;
}

export function createGuardedProfileAdapter(
  profile: DecryptedStorageProfile,
  options: {
    readonly allowPrivate?: boolean;
    readonly dnsLookup?: DnsLookupAllFn;
  } = {},
): StorageAdapter {
  const agents = createGuardedHttpAgents({
    allowPrivate: options.allowPrivate,
    dnsLookup: options.dnsLookup,
    keepAlive: true,
  });

  return new R2StorageAdapter({
    endpoint: profile.endpoint,
    region: profile.region,
    accessKeyId: profile.accessKeyId,
    secretAccessKey: profile.secretAccessKey,
    privateBucket: profile.privateBucket,
    publicBucket: profile.publicBucket,
    publicBaseUrl: profile.publicBaseUrl,
    forcePathStyle: profile.forcePathStyle,
    requestHandler: {
      httpAgent: agents.httpAgent,
      httpsAgent: agents.httpsAgent,
    },
  });
}

/**
 * Wraps a single StorageAdapter as a StorageRouter for unit tests and single-storage call sites.
 */
export function singleStorageRouter(adapter: StorageAdapter): StorageRouter {
  return {
    forProfile(ref: StorageProfileRef): StorageAdapter {
      if (ref !== null) {
        throw new StorageProfileUnavailableError(ref);
      }
      return adapter;
    },
    active() {
      return { ref: null, adapter };
    },
  };
}

// ponytail: in-process cache, single Node process only; add a version row + poll if the server ever runs multi-process
export class StorageRegistry implements StorageRouter {
  private readonly sqlite: SqliteClient;
  private readonly envAdapter: StorageAdapter;
  private readonly secretKeys: readonly Buffer[];
  private readonly createAdapter: (profile: DecryptedStorageProfile) => StorageAdapter;
  private entries = new Map<string, CachedProfileEntry>();
  private activeProfileId: string | null = null;
  private loaded = false;

  constructor(deps: StorageRegistryDeps) {
    this.sqlite = deps.sqlite;
    this.envAdapter = deps.envAdapter;
    this.secretKeys = deps.secretKeys;
    this.createAdapter = deps.createAdapter;
  }

  private ensureLoaded(): void {
    if (!this.loaded) {
      this.reload();
    }
  }

  /**
   * Synchronously reloads all custom storage profiles from SQLite, decrypting secrets,
   * re-encrypting fallback-decrypted rows with the primary key, and reusing adapters whose
   * `updated_at` and ciphertext did not change.
   */
  reload(): void {
    const rows = this.sqlite
      .prepare<[], StorageProfileRow>(
        `SELECT
          id, name, provider, endpoint, region, force_path_style,
          access_key_id, secret_ciphertext, private_bucket, public_bucket,
          public_base_url, is_active, created_at, updated_at
         FROM storage_profiles
         ORDER BY created_at ASC, id ASC`,
      )
      .all();

    const nextEntries = new Map<string, CachedProfileEntry>();
    let nextActiveId: string | null = null;

    for (const row of rows) {
      if (row.is_active === 1) {
        nextActiveId = row.id;
      }

      const prev = this.entries.get(row.id);
      if (
        prev !== undefined &&
        prev.status === 'ready' &&
        prev.updatedAt === row.updated_at &&
        prev.secretCiphertext === row.secret_ciphertext
      ) {
        nextEntries.set(row.id, prev);
        continue;
      }

      const opened = openSecret(this.secretKeys, row.id, row.secret_ciphertext);
      if (!opened.ok) {
        nextEntries.set(row.id, {
          status: 'locked',
          updatedAt: row.updated_at,
          secretCiphertext: row.secret_ciphertext,
          adapter: new LockedStorageAdapter(row.id, row.public_base_url),
        });
        continue;
      }

      let effectiveCiphertext = row.secret_ciphertext;
      if (opened.usedFallback && this.secretKeys[0] !== undefined) {
        effectiveCiphertext = sealSecret(this.secretKeys[0], row.id, opened.plaintext);
        this.sqlite
          .prepare('UPDATE storage_profiles SET secret_ciphertext = ? WHERE id = ?')
          .run(effectiveCiphertext, row.id);
      }

      const adapter = this.createAdapter({
        id: row.id,
        name: row.name,
        provider: row.provider,
        endpoint: row.endpoint,
        region: row.region,
        forcePathStyle: row.force_path_style === 1,
        accessKeyId: row.access_key_id,
        secretAccessKey: opened.plaintext,
        privateBucket: row.private_bucket,
        publicBucket: row.public_bucket,
        publicBaseUrl: row.public_base_url,
        isActive: row.is_active === 1,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      });

      nextEntries.set(row.id, {
        status: 'ready',
        updatedAt: row.updated_at,
        secretCiphertext: effectiveCiphertext,
        adapter,
      });
    }

    this.entries = nextEntries;
    this.activeProfileId = nextActiveId;
    this.loaded = true;
  }

  forProfile(ref: StorageProfileRef): StorageAdapter {
    if (ref === null) {
      return this.envAdapter;
    }
    this.ensureLoaded();
    const entry = this.entries.get(ref);
    if (entry === undefined) {
      throw new StorageProfileUnavailableError(ref);
    }
    return entry.adapter;
  }

  active(): { readonly ref: StorageProfileRef; readonly adapter: StorageAdapter } {
    this.ensureLoaded();
    if (this.activeProfileId === null) {
      return { ref: null, adapter: this.envAdapter };
    }
    return {
      ref: this.activeProfileId,
      adapter: this.forProfile(this.activeProfileId),
    };
  }

  statusOf(id: string): 'ready' | 'locked' {
    if (id === ENV_PROFILE_ID) {
      return 'ready';
    }
    this.ensureLoaded();
    const entry = this.entries.get(id);
    if (entry === undefined) {
      throw new StorageProfileUnavailableError(id);
    }
    return entry.status;
  }
}
