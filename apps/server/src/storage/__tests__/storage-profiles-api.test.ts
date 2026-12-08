import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  ApiErrorResponseSchema,
  HealthResponseSchema,
  StorageProfileActivateResponseSchema,
  StorageProfileDeleteResponseSchema,
  StorageProfileMutationResponseSchema,
  StorageProfilesListResponseSchema,
  StorageTestResultSchema,
} from '@shizuku/shared';
import { afterEach, describe, expect, it } from 'vitest';

// @ts-expect-error ESM script without .d.ts declarations
import { startFakeS3Server } from '../../../../../scripts/fake-s3.mjs';
import { createApp } from '../../app.js';
import { hashPassword } from '../../auth/password.js';
import { createSession } from '../../auth/session.js';
import { createApiToken } from '../../auth/tokens.js';
import { createDatabase, media, uploads } from '../../db/index.js';
import { LocalS3MockAdapter } from '../local-mock.js';
import { deriveStorageSecretKey, sealSecret } from '../secret-box.js';
import type { ProbeHttpRequestFn } from '../probe.js';

const SESSION_SECRET = 'storage-api-test-session-secret-0123456789abcdef0123456789';
const SITE_BASE_URL = 'http://127.0.0.1:4190';

describe('Storage profiles admin API (/api/v1/storage/*) against in-process fake S3', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) {
        await fn();
      }
    }
  });

  async function setupHarness(options: {
    readonly allowPrivateEndpoints?: boolean;
    readonly allowedBuckets?: readonly string[];
    readonly corsEnabled?: boolean;
  } = {}) {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'shizuku-storage-api-'));
    cleanups.push(() => rm(tmpDir, { recursive: true, force: true }));

    const fakeS3 = await startFakeS3Server({
      host: '127.0.0.1',
      port: 0,
      allowedBuckets: options.allowedBuckets,
      corsEnabled: options.corsEnabled,
    });
    cleanups.push(() => fakeS3.close());

    let currentMs = 1_764_691_200_000;
    const now = () => currentMs;

    const db = createDatabase(':memory:');
    cleanups.push(async () => db.close());

    const envStorage = new LocalS3MockAdapter({
      rootDir: path.join(tmpDir, 'mock-s3'),
      baseUrl: SITE_BASE_URL,
      publicBaseUrl: `${SITE_BASE_URL}/_mock-s3/public`,
      signingSecret: SESSION_SECRET,
      allowedOrigins: [SITE_BASE_URL],
      now,
    });
    const envMockRoutes = envStorage.createRoutes();

    // Route localhost mock-s3 URLs in-process while sending all fake-s3 traffic over real TCP HTTP.
    const probeHttpRequest: ProbeHttpRequestFn = async (input) => {
      if (input.url.startsWith(`${SITE_BASE_URL}/_mock-s3/`)) {
        const parsed = new URL(input.url);
        const res = await envMockRoutes.request(`${parsed.pathname}${parsed.search}`, {
          method: input.method,
          headers: input.headers,
        });
        const headers: Record<string, string | undefined> = {};
        res.headers.forEach((v, k) => {
          headers[k.toLowerCase()] = v;
        });
        return {
          statusCode: res.status,
          headers,
          body: Buffer.from(await res.arrayBuffer()),
        };
      }
      const { defaultProbeHttpRequest } = await import('../probe.js');
      return defaultProbeHttpRequest(input);
    };

    const adminHash = await hashPassword('storage-admin-password');
    const session = createSession(db.sqlite, {
      sessionSecret: SESSION_SECRET,
      nowMs: currentMs,
    });
    const sessionCookie = `shizuku_session=${session.rawToken}`;

    const readToken = createApiToken(db.sqlite, { name: 'ReadOnly', scopes: ['read'] }, currentMs);
    const writeToken = createApiToken(
      db.sqlite,
      { name: 'ReadWrite', scopes: ['read', 'write'] },
      currentMs,
    );

    const app = createApp({
      sqlite: db.sqlite,
      storage: envStorage,
      storageProfiles: {
        allowPrivateEndpoints: options.allowPrivateEndpoints ?? true,
        probeHttpRequest,
      },
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
      now,
    });

    const validPayload = {
      name: 'Fake S3 Backup',
      provider: 's3' as const,
      endpoint: fakeS3.endpoint,
      region: 'us-east-1',
      forcePathStyle: true,
      accessKeyId: 'AKIA1234567890WXYZ',
      secretAccessKey: 'SUPER_SECRET_KEY_NEVER_LEAK_987654321',
      privateBucket: 'shizuku-priv',
      publicBucket: 'shizuku-pub',
      publicBaseUrl: `${fakeS3.endpoint}/shizuku-pub`,
    };

    return {
      app,
      db,
      fakeS3,
      envStorage,
      sessionCookie,
      readAuth: `Bearer ${readToken.plainToken}`,
      writeAuth: `Bearer ${writeToken.plainToken}`,
      validPayload,
      now,
      advanceMs(delta: number) {
        currentMs += delta;
      },
    };
  }

  it('enforces admin-session-only auth across all 7 endpoints (401 unauthenticated, 403 valid read/write Bearer, 200/201 session)', async () => {
    const h = await setupHarness();

    // Seed one custom profile first using admin session so :id routes target a real id
    const createSeed = await h.app.request('/api/v1/storage/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: h.sessionCookie },
      body: JSON.stringify(h.validPayload),
    });
    expect(createSeed.status).toBe(201);
    const seedBody = StorageProfileMutationResponseSchema.parse(await createSeed.json());
    const id = seedBody.profile.id;

    const endpoints: Array<{
      readonly label: string;
      readonly method: string;
      readonly path: string;
      readonly body?: unknown;
    }> = [
      { label: 'GET list', method: 'GET', path: '/api/v1/storage/profiles' },
      { label: 'POST create', method: 'POST', path: '/api/v1/storage/profiles', body: { ...h.validPayload, name: 'Auth Check' } },
      { label: 'PATCH update', method: 'PATCH', path: `/api/v1/storage/profiles/${id}`, body: { name: 'Renamed Auth' } },
      { label: 'POST activate', method: 'POST', path: `/api/v1/storage/profiles/${id}/activate` },
      { label: 'POST test saved', method: 'POST', path: `/api/v1/storage/profiles/${id}/test` },
      { label: 'POST test draft', method: 'POST', path: '/api/v1/storage/test', body: h.validPayload },
      { label: 'DELETE profile', method: 'DELETE', path: `/api/v1/storage/profiles/${id}` },
    ];

    for (const ep of endpoints) {
      const initBase =
        ep.body !== undefined
          ? {
              method: ep.method,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(ep.body),
            }
          : { method: ep.method };

      // 1. Unauthenticated -> 401
      const noAuthRes = await h.app.request(ep.path, initBase);
      expect(noAuthRes.status, `${ep.label} no auth`).toBe(401);

      // 2. Valid read Bearer token -> 403 FORBIDDEN
      const readRes = await h.app.request(ep.path, {
        ...initBase,
        headers: { ...(initBase.headers ?? {}), Authorization: h.readAuth },
      });
      expect(readRes.status, `${ep.label} read bearer`).toBe(403);
      expect(ApiErrorResponseSchema.parse(await readRes.json()).error.code).toBe('FORBIDDEN');

      // 3. Valid write Bearer token -> 403 FORBIDDEN
      const writeRes = await h.app.request(ep.path, {
        ...initBase,
        headers: { ...(initBase.headers ?? {}), Authorization: h.writeAuth },
      });
      expect(writeRes.status, `${ep.label} write bearer`).toBe(403);
      expect(ApiErrorResponseSchema.parse(await writeRes.json()).error.code).toBe('FORBIDDEN');

      // 4. Invalid Bearer token -> 401
      const badBearerRes = await h.app.request(ep.path, {
        ...initBase,
        headers: { ...(initBase.headers ?? {}), Authorization: 'Bearer shz_invalid_token_value' },
      });
      expect(badBearerRes.status, `${ep.label} bad bearer`).toBe(401);
    }

    // Admin session succeeds on GET list & POST test draft
    const adminListRes = await h.app.request('/api/v1/storage/profiles', {
      headers: { Cookie: h.sessionCookie },
    });
    expect(adminListRes.status).toBe(200);
    expect(adminListRes.headers.get('cache-control')).toBe('no-store');
    const listBody = StorageProfilesListResponseSchema.parse(await adminListRes.json());
    expect(listBody.items[0]?.id).toBe('env');
    expect(listBody.items).toHaveLength(2);
  });

  it('never leaks plaintext secretAccessKey in POST/GET/PATCH responses or SQLite storage_profiles rows', async () => {
    const h = await setupHarness();
    const secret = h.validPayload.secretAccessKey;

    const createRes = await h.app.request('/api/v1/storage/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: h.sessionCookie },
      body: JSON.stringify(h.validPayload),
    });
    expect(createRes.status).toBe(201);
    const createText = await createRes.text();
    expect(createText).not.toContain(secret);
    expect(createText).not.toContain(h.validPayload.accessKeyId);
    expect(createText).toContain('****WXYZ');

    const created = StorageProfileMutationResponseSchema.parse(JSON.parse(createText));
    const profileId = created.profile.id;

    // GET list text search
    const listRes = await h.app.request('/api/v1/storage/profiles', {
      headers: { Cookie: h.sessionCookie },
    });
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    expect(listText).not.toContain(secret);
    expect(listText).not.toContain(h.validPayload.accessKeyId);

    // PATCH rename without secret -> preserves existing secret and still passes probe
    const patchRes = await h.app.request(`/api/v1/storage/profiles/${profileId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: h.sessionCookie },
      body: JSON.stringify({ name: 'Fake S3 Renamed' }),
    });
    expect(patchRes.status).toBe(200);
    const patchText = await patchRes.text();
    expect(patchText).not.toContain(secret);
    const patched = StorageProfileMutationResponseSchema.parse(JSON.parse(patchText));
    expect(patched.profile.name).toBe('Fake S3 Renamed');
    expect(patched.test.ok).toBe(true);

    // Inspect raw SQLite row -> ciphertext must NOT contain plaintext secret
    const rawRow = h.db.sqlite
      .prepare<[string], Record<string, unknown>>('SELECT * FROM storage_profiles WHERE id = ?')
      .get(profileId);
    expect(rawRow).toBeDefined();
    expect(JSON.stringify(rawRow)).not.toContain(secret);
    expect(String(rawRow?.secret_ciphertext)).toMatch(/^v1\./);

    // Saved test still passes with kept secret
    const savedTestRes = await h.app.request(`/api/v1/storage/profiles/${profileId}/test`, {
      method: 'POST',
      headers: { Cookie: h.sessionCookie },
    });
    expect(savedTestRes.status).toBe(200);
    expect(StorageTestResultSchema.parse(await savedTestRes.json()).ok).toBe(true);

    // Draft test with baseProfileId and blank secret works when endpoint & key are unchanged
    const draftReuseRes = await h.app.request('/api/v1/storage/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: h.sessionCookie },
      body: JSON.stringify({
        ...h.validPayload,
        secretAccessKey: '',
        baseProfileId: profileId,
      }),
    });
    expect(draftReuseRes.status).toBe(200);
    expect(StorageTestResultSchema.parse(await draftReuseRes.json()).ok).toBe(true);

    // Changing endpoint without providing secret -> 400 on both PATCH and draft test
    const patchNoSecret = await h.app.request(`/api/v1/storage/profiles/${profileId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: h.sessionCookie },
      body: JSON.stringify({ endpoint: 'http://127.0.0.1:9999' }),
    });
    expect(patchNoSecret.status).toBe(400);

    const draftNoSecretChangedKey = await h.app.request('/api/v1/storage/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: h.sessionCookie },
      body: JSON.stringify({
        ...h.validPayload,
        accessKeyId: 'AKIA_CHANGED_KEY_ID',
        secretAccessKey: '',
        baseProfileId: profileId,
      }),
    });
    expect(draftNoSecretChangedKey.status).toBe(400);
  });

  it('rejects failed probes with 422 without persisting, enforces locked fields & delete guards, and activates custom/env cleanly', async () => {
    const h = await setupHarness({
      allowedBuckets: ['shizuku-priv', 'shizuku-pub'],
    });

    // 1. Probe fails (missing bucket) -> POST returns 422 STORAGE_TEST_FAILED and inserts 0 rows
    const failCreate = await h.app.request('/api/v1/storage/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: h.sessionCookie },
      body: JSON.stringify({
        ...h.validPayload,
        privateBucket: 'missing-bucket',
      }),
    });
    expect(failCreate.status).toBe(422);
    const failErr = ApiErrorResponseSchema.parse(await failCreate.json());
    expect(failErr.error.code).toBe('STORAGE_TEST_FAILED');
    const rowCount = h.db.sqlite
      .prepare<[], { readonly cnt: number }>('SELECT COUNT(*) AS cnt FROM storage_profiles')
      .get();
    expect(rowCount?.cnt).toBe(0);

    // 2. Valid create succeeds
    const createRes = await h.app.request('/api/v1/storage/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: h.sessionCookie },
      body: JSON.stringify(h.validPayload),
    });
    expect(createRes.status).toBe(201);
    const created = StorageProfileMutationResponseSchema.parse(await createRes.json());
    const id = created.profile.id;

    // 3. Activate custom profile -> activeId === id; deleting active profile returns 409 ACTIVE
    const actCustomRes = await h.app.request(`/api/v1/storage/profiles/${id}/activate`, {
      method: 'POST',
      headers: { Cookie: h.sessionCookie },
    });
    expect(actCustomRes.status).toBe(200);
    expect(StorageProfileActivateResponseSchema.parse(await actCustomRes.json()).activeId).toBe(id);

    const delActiveRes = await h.app.request(`/api/v1/storage/profiles/${id}`, {
      method: 'DELETE',
      headers: { Cookie: h.sessionCookie },
    });
    expect(delActiveRes.status).toBe(409);
    expect(ApiErrorResponseSchema.parse(await delActiveRes.json()).error.details?.reason).toBe('ACTIVE');

    // Deleting env -> 409 ENV_READONLY
    const delEnvRes = await h.app.request('/api/v1/storage/profiles/env', {
      method: 'DELETE',
      headers: { Cookie: h.sessionCookie },
    });
    expect(delEnvRes.status).toBe(409);
    expect(ApiErrorResponseSchema.parse(await delEnvRes.json()).error.details?.reason).toBe('ENV_READONLY');

    // 4. Activate env -> activeId === 'env', zero rows have is_active = 1
    const actEnvRes = await h.app.request('/api/v1/storage/profiles/env/activate', {
      method: 'POST',
      headers: { Cookie: h.sessionCookie },
    });
    expect(actEnvRes.status).toBe(200);
    expect(StorageProfileActivateResponseSchema.parse(await actEnvRes.json()).activeId).toBe('env');
    const activeRows = h.db.sqlite
      .prepare<[], { readonly cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM storage_profiles WHERE is_active = 1',
      )
      .get();
    expect(activeRows?.cnt).toBe(0);

    // 5. Attach a trashed media row to custom profile -> lockedFields enforced & delete returns 409 IN_USE with mediaCount
    const nowMs = h.now();
    h.db.db
      .insert(media)
      .values({
        id: 'm_trashed_on_custom',
        sha256: 'e'.repeat(64),
        mediaType: 'image',
        mimeType: 'image/png',
        sizeBytes: 123,
        width: 100,
        height: 100,
        originalKey: 'originals/2026/12/m.png',
        displayKey: 'display/2026/12/m_1920.webp',
        thumbKey: 'thumbs/2026/12/m_640.webp',
        thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
        storageProfileId: id,
        createdAt: nowMs,
        updatedAt: nowMs,
        deletedAt: nowMs, // even trashed media locks & blocks deletion
      })
      .run();

    const delInUseRes = await h.app.request(`/api/v1/storage/profiles/${id}`, {
      method: 'DELETE',
      headers: { Cookie: h.sessionCookie },
    });
    expect(delInUseRes.status).toBe(409);
    const delInUseErr = ApiErrorResponseSchema.parse(await delInUseRes.json());
    expect(delInUseErr.error.details?.reason).toBe('IN_USE');
    expect(delInUseErr.error.details?.mediaCount).toBe(1);

    // Changing privateBucket while in use -> 409 IN_USE with lockedFields
    const patchLockedRes = await h.app.request(`/api/v1/storage/profiles/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: h.sessionCookie },
      body: JSON.stringify({ privateBucket: 'other-priv' }),
    });
    expect(patchLockedRes.status).toBe(409);
    const patchLockedErr = ApiErrorResponseSchema.parse(await patchLockedRes.json());
    expect(patchLockedErr.error.details?.reason).toBe('IN_USE');
    expect(patchLockedErr.error.details?.lockedFields).toEqual(['privateBucket']);

    // Changing publicBaseUrl while in use -> 200 OK (trailing slash normalized)
    const patchPublicBaseRes = await h.app.request(`/api/v1/storage/profiles/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: h.sessionCookie },
      body: JSON.stringify({ publicBaseUrl: `${h.fakeS3.endpoint}/shizuku-pub/` }),
    });
    expect(patchPublicBaseRes.status).toBe(200);

    // Remove media, add an expired upload session -> delete prunes expired upload and succeeds with 200
    h.db.sqlite.prepare('DELETE FROM media WHERE id = ?').run('m_trashed_on_custom');
    h.db.db
      .insert(uploads)
      .values({
        id: 'up_stale_custom',
        sha256: 'f'.repeat(64),
        sizeBytes: 100,
        mimeType: 'image/png',
        storageProfileId: id,
        createdAt: nowMs - 3_600_000,
        expiresAt: nowMs - 1000,
      })
      .run();

    const delOkRes = await h.app.request(`/api/v1/storage/profiles/${id}`, {
      method: 'DELETE',
      headers: { Cookie: h.sessionCookie },
    });
    expect(delOkRes.status).toBe(200);
    expect(StorageProfileDeleteResponseSchema.parse(await delOkRes.json())).toEqual({
      id,
      deleted: true,
    });
  });

  it('blocks private endpoints with ENDPOINT_BLOCKED when allowPrivateEndpoints=false and sends zero requests to fake S3', async () => {
    const h = await setupHarness({ allowPrivateEndpoints: false });
    expect(h.fakeS3.requests).toHaveLength(0);

    const testRes = await h.app.request('/api/v1/storage/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: h.sessionCookie },
      body: JSON.stringify({
        ...h.validPayload,
        endpoint: `https://127.0.0.1:${h.fakeS3.port}`,
        publicBaseUrl: `https://127.0.0.1:${h.fakeS3.port}/shizuku-pub`,
      }),
    });
    expect(testRes.status).toBe(200);
    const body = StorageTestResultSchema.parse(await testRes.json());
    expect(body.ok).toBe(false);
    expect(body.checks[0]).toEqual({
      id: 'endpoint',
      status: 'fail',
      reason: 'ENDPOINT_BLOCKED',
    });
    expect(h.fakeS3.requests).toHaveLength(0);
  });

  it('reports locked profile status, marks /api/health storage error when active profile is locked, and unlocks on PATCH with new secret', async () => {
    const h = await setupHarness();

    const createRes = await h.app.request('/api/v1/storage/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: h.sessionCookie },
      body: JSON.stringify(h.validPayload),
    });
    const created = StorageProfileMutationResponseSchema.parse(await createRes.json());
    const id = created.profile.id;

    await h.app.request(`/api/v1/storage/profiles/${id}/activate`, {
      method: 'POST',
      headers: { Cookie: h.sessionCookie },
    });

    // Corrupt ciphertext with an unknown key and rebuild app to simulate key mismatch on restart
    const wrongKey = deriveStorageSecretKey('wrong-key-0123456789abcdef0123456789abcdef');
    h.db.sqlite
      .prepare('UPDATE storage_profiles SET secret_ciphertext = ? WHERE id = ?')
      .run(sealSecret(wrongKey, id, 'lost'), id);

    const restartedApp = createApp({
      sqlite: h.db.sqlite,
      storage: h.envStorage,
      storageProfiles: { allowPrivateEndpoints: true },
      adminPasswordHash: await hashPassword('storage-admin-password'),
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
      now: h.now,
    });

    const healthRes = await restartedApp.request('/api/health');
    expect(healthRes.status).toBe(503);
    expect(HealthResponseSchema.parse(await healthRes.json())).toMatchObject({
      ok: false,
      db: 'ok',
      storage: 'error',
    });

    const listBody = StorageProfilesListResponseSchema.parse(
      await (
        await restartedApp.request('/api/v1/storage/profiles', {
          headers: { Cookie: h.sessionCookie },
        })
      ).json(),
    );
    expect(listBody.items.find((p) => p.id === id)?.status).toBe('locked');

    const testLocked = await restartedApp.request(`/api/v1/storage/profiles/${id}/test`, {
      method: 'POST',
      headers: { Cookie: h.sessionCookie },
    });
    expect(testLocked.status).toBe(409);
    expect(ApiErrorResponseSchema.parse(await testLocked.json()).error.details?.reason).toBe('LOCKED');

    // Re-entering secretAccessKey via PATCH unlocks the profile and restores health
    const unlockRes = await restartedApp.request(`/api/v1/storage/profiles/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: h.sessionCookie },
      body: JSON.stringify({ secretAccessKey: 'NEW_WORKING_SECRET_KEY' }),
    });
    expect(unlockRes.status).toBe(200);
    expect(StorageProfileMutationResponseSchema.parse(await unlockRes.json()).profile.status).toBe(
      'ready',
    );

    const healthAfter = await restartedApp.request('/api/health');
    expect(healthAfter.status).toBe(200);
    expect(HealthResponseSchema.parse(await healthAfter.json()).storage).toBe('ok');
  });
});
