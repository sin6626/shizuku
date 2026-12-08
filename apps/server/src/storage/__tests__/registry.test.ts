import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDatabase, storageProfiles } from '../../db/index.js';
import { LocalS3MockAdapter } from '../local-mock.js';
import {
  ENV_PROFILE_ID,
  LockedStorageAdapter,
  StorageProfileUnavailableError,
  StorageRegistry,
  type DecryptedStorageProfile,
} from '../registry.js';
import { buildStorageSecretKeys, deriveStorageSecretKey, openSecret, sealSecret } from '../secret-box.js';
import type { StorageAdapter } from '../types.js';

describe('StorageRegistry hot reload, instance caching, locked fallback, and key re-encryption', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) {
        await fn();
      }
    }
  });

  async function makeEnvAdapter(prefix = 'shizuku-reg-'): Promise<LocalS3MockAdapter> {
    const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    return new LocalS3MockAdapter({
      rootDir: dir,
      baseUrl: 'http://env.example.test',
      publicBaseUrl: 'https://env-pub.example.test',
      signingSecret: 'env-signing-secret',
    });
  }

  function makeDummyAdapter(profile: DecryptedStorageProfile): StorageAdapter {
    const noop = async () => {
      throw new Error('not implemented');
    };
    return {
      createPresignedPutUrl: noop,
      createPresignedGetUrl: async (p) => `${profile.endpoint}/signed/${p.key}`,
      getObjectStream: noop,
      getObjectBuffer: noop,
      putObject: noop,
      copyPrivateToPublic: noop,
      deleteObject: noop,
      deleteObjects: noop,
      headObject: noop,
      getPublicUrl: (key) => `${profile.publicBaseUrl}/${key}`,
    };
  }

  it('defaults to env adapter on empty table, caches adapters by updated_at, and routes active() by is_active', async () => {
    const db = createDatabase(':memory:');
    cleanups.push(async () => db.close());
    const envAdapter = await makeEnvAdapter();
    const key = deriveStorageSecretKey('registry-test-key-0123456789abcdef0123456789');

    const createAdapter = vi.fn((profile: DecryptedStorageProfile) => makeDummyAdapter(profile));
    const registry = new StorageRegistry({
      sqlite: db.sqlite,
      envAdapter,
      secretKeys: [key],
      createAdapter,
    });

    expect(registry.forProfile(null)).toBe(envAdapter);
    expect(registry.active()).toEqual({ ref: null, adapter: envAdapter });
    expect(registry.statusOf(ENV_PROFILE_ID)).toBe('ready');
    expect(() => registry.forProfile('missing_id')).toThrow(StorageProfileUnavailableError);

    const now = 1_764_691_200_000;
    db.db
      .insert(storageProfiles)
      .values({
        id: 'prof_1',
        name: 'Custom One',
        provider: 's3',
        endpoint: 'https://s3-1.example.test',
        region: 'us-east-1',
        forcePathStyle: 1,
        accessKeyId: 'AKIA1111111111',
        secretCiphertext: sealSecret(key, 'prof_1', 'secret-1'),
        privateBucket: 'priv-1',
        publicBucket: 'pub-1',
        publicBaseUrl: 'https://pub-1.example.test',
        isActive: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    registry.reload();
    expect(createAdapter).toHaveBeenCalledTimes(1);
    const firstInstance = registry.forProfile('prof_1');
    expect(registry.statusOf('prof_1')).toBe('ready');
    expect(registry.active()).toEqual({ ref: null, adapter: envAdapter });

    // Reloading without changing updated_at reuses the exact cached instance
    registry.reload();
    expect(createAdapter).toHaveBeenCalledTimes(1);
    expect(registry.forProfile('prof_1')).toBe(firstInstance);

    // Updating updated_at (and activating) replaces the cached instance and switches active()
    db.sqlite
      .prepare('UPDATE storage_profiles SET is_active = 1, updated_at = ? WHERE id = ?')
      .run(now + 1000, 'prof_1');
    registry.reload();
    expect(createAdapter).toHaveBeenCalledTimes(2);
    const secondInstance = registry.forProfile('prof_1');
    expect(secondInstance).not.toBe(firstInstance);
    expect(registry.active()).toEqual({ ref: 'prof_1', adapter: secondInstance });
  });

  it('marks undecryptable profiles as locked while preserving getPublicUrl and failing mutating/presign calls', async () => {
    const db = createDatabase(':memory:');
    cleanups.push(async () => db.close());
    const envAdapter = await makeEnvAdapter();
    const oldKey = deriveStorageSecretKey('old-lost-key-0123456789abcdef0123456789');
    const currentKey = deriveStorageSecretKey('new-current-key-0123456789abcdef0123456789');

    const now = 1_764_691_200_000;
    db.db
      .insert(storageProfiles)
      .values({
        id: 'prof_locked',
        name: 'Locked Profile',
        provider: 'r2',
        endpoint: 'https://acc.r2.cloudflarestorage.com',
        region: 'auto',
        forcePathStyle: 1,
        accessKeyId: 'AKIA_LOCKED_1234',
        secretCiphertext: sealSecret(oldKey, 'prof_locked', 'lost-secret'),
        privateBucket: 'priv-locked',
        publicBucket: 'pub-locked',
        publicBaseUrl: 'https://cdn-locked.example.test',
        isActive: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const registry = new StorageRegistry({
      sqlite: db.sqlite,
      envAdapter,
      secretKeys: [currentKey],
      createAdapter: (profile) => makeDummyAdapter(profile),
    });
    registry.reload();

    expect(registry.statusOf('prof_locked')).toBe('locked');
    const lockedAdapter = registry.forProfile('prof_locked');
    expect(lockedAdapter).toBeInstanceOf(LockedStorageAdapter);
    expect(registry.active()).toEqual({ ref: 'prof_locked', adapter: lockedAdapter });

    // Public URL resolution keeps working so public gallery stays intact
    expect(lockedAdapter.getPublicUrl('thumbs/2026/12/a_640.webp')).toBe(
      'https://cdn-locked.example.test/thumbs/2026/12/a_640.webp',
    );

    // Private presigning / object operations fail closed with StorageProfileUnavailableError
    await expect(
      lockedAdapter.createPresignedGetUrl({
        bucket: 'private',
        key: 'originals/2026/12/a.png',
        expiresInSeconds: 900,
      }),
    ).rejects.toThrow(StorageProfileUnavailableError);

    await expect(
      lockedAdapter.createPresignedPutUrl({
        bucket: 'private',
        key: 'staging/up_1',
        contentType: 'image/png',
        contentLength: 100,
        expiresInSeconds: 900,
      }),
    ).rejects.toThrow(StorageProfileUnavailableError);

    // Built-in env adapter remains completely unaffected
    expect(registry.forProfile(null)).toBe(envAdapter);
  });

  it('re-encrypts ciphertext with the primary key in SQLite when decrypted via fallback key', async () => {
    const db = createDatabase(':memory:');
    cleanups.push(async () => db.close());
    const envAdapter = await makeEnvAdapter();

    const sessionSecret = 'session-secret-fallback-0123456789abcdef0123456789';
    const dedicatedKey = 'dedicated-primary-storage-key-0123456789abcdef0123';
    const fallbackDerived = deriveStorageSecretKey(sessionSecret);
    const primaryDerived = deriveStorageSecretKey(dedicatedKey);

    const plaintextSecret = 'my-secret-access-key-before-rotation';
    const originalCiphertext = sealSecret(fallbackDerived, 'prof_migrate', plaintextSecret);
    const now = 1_764_691_200_000;

    db.db
      .insert(storageProfiles)
      .values({
        id: 'prof_migrate',
        name: 'Migrated Profile',
        provider: 'r2',
        endpoint: 'https://acc.r2.cloudflarestorage.com',
        region: 'auto',
        forcePathStyle: 1,
        accessKeyId: 'AKIA_MIGRATE_9999',
        secretCiphertext: originalCiphertext,
        privateBucket: 'priv-mig',
        publicBucket: 'pub-mig',
        publicBaseUrl: 'https://pub-mig.example.test',
        isActive: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const secretKeys = buildStorageSecretKeys({
      sessionSecret,
      storageEncryptionKey: dedicatedKey,
    });
    const receivedSecrets: string[] = [];
    const registry = new StorageRegistry({
      sqlite: db.sqlite,
      envAdapter,
      secretKeys,
      createAdapter: (profile) => {
        receivedSecrets.push(profile.secretAccessKey);
        return makeDummyAdapter(profile);
      },
    });
    registry.reload();

    expect(registry.statusOf('prof_migrate')).toBe('ready');
    expect(receivedSecrets).toEqual([plaintextSecret]);

    const row = db.sqlite
      .prepare<[string], { readonly secret_ciphertext: string }>(
        'SELECT secret_ciphertext FROM storage_profiles WHERE id = ?',
      )
      .get('prof_migrate');
    expect(row?.secret_ciphertext).toBeDefined();
    expect(row?.secret_ciphertext).not.toBe(originalCiphertext);

    // The rewritten ciphertext now decrypts directly with primaryDerived alone (no fallback needed)
    expect(openSecret([primaryDerived], 'prof_migrate', row!.secret_ciphertext)).toEqual({
      ok: true,
      plaintext: plaintextSecret,
      usedFallback: false,
    });
  });
});
