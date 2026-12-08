import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';

import { createApp } from '../../app.js';
import { hashPassword } from '../../auth/password.js';
import { createApiToken } from '../../auth/tokens.js';
import { createDatabase, media, storageProfiles, uploads } from '../../db/index.js';
import { runDailyMaintenance } from '../../maintenance/daily.js';
import { LocalS3MockAdapter } from '../local-mock.js';
import { StorageRegistry } from '../registry.js';
import { deriveStorageSecretKey, sealSecret } from '../secret-box.js';

const SESSION_SECRET = 'multi-profile-session-secret-0123456789abcdef0123456789';
const SITE_BASE_URL = 'http://127.0.0.1:4190';
const ENV_BASE_URL = 'http://env-store.test';
const ENV_PUBLIC_BASE_URL = 'https://env-cdn.example.test/public';
const B_BASE_URL = 'http://profile-b.test';
const B_PUBLIC_BASE_URL = 'https://b-cdn.example.test/public';

function sha256Hex(buffer: Uint8Array): string {
  return createHash('sha256').update(buffer).digest('hex');
}

async function makePng(r: number, g: number, b: number, width = 200, height = 150): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 4, background: { r, g, b, alpha: 1 } },
  })
    .png()
    .toBuffer();
}

describe('Multi-profile StorageRouter zero-broken-link regression', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) {
        await fn();
      }
    }
  });

  async function setupMultiProfileApp() {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'shizuku-multi-profile-'));
    cleanups.push(() => rm(tmpDir, { recursive: true, force: true }));

    let currentMs = 1_764_691_200_000;
    const now = () => currentMs;

    const db = createDatabase(':memory:');
    cleanups.push(async () => db.close());

    const envAdapter = new LocalS3MockAdapter({
      rootDir: path.join(tmpDir, 'env-s3'),
      baseUrl: ENV_BASE_URL,
      publicBaseUrl: ENV_PUBLIC_BASE_URL,
      signingSecret: 'env-signing-secret',
      now,
    });
    const profileBAdapter = new LocalS3MockAdapter({
      rootDir: path.join(tmpDir, 'profile-b-s3'),
      baseUrl: B_BASE_URL,
      publicBaseUrl: B_PUBLIC_BASE_URL,
      signingSecret: 'profile-b-signing-secret',
      now,
    });

    const envMockApp = envAdapter.createRoutes();
    const bMockApp = profileBAdapter.createRoutes();

    const secretKey = deriveStorageSecretKey(SESSION_SECRET);
    const profileBId = '01JFA_PROFILE_B_0000000000';
    db.db
      .insert(storageProfiles)
      .values({
        id: profileBId,
        name: 'Secondary S3',
        provider: 's3',
        endpoint: B_BASE_URL,
        region: 'us-east-1',
        forcePathStyle: 1,
        accessKeyId: 'AKIA_PROFILE_B_1234',
        secretCiphertext: sealSecret(secretKey, profileBId, 'profile-b-secret'),
        privateBucket: 'b-private',
        publicBucket: 'b-public',
        publicBaseUrl: B_PUBLIC_BASE_URL,
        isActive: 0,
        createdAt: currentMs,
        updatedAt: currentMs,
      })
      .run();

    const registry = new StorageRegistry({
      sqlite: db.sqlite,
      envAdapter,
      secretKeys: [secretKey],
      createAdapter: (profile) => {
        if (profile.id === profileBId) {
          return profileBAdapter;
        }
        throw new Error(`Unexpected profile ${profile.id}`);
      },
    });
    registry.reload();

    const adminHash = await hashPassword('multi-profile-pass');
    const writeToken = createApiToken(
      db.sqlite,
      { name: 'MultiWriter', scopes: ['read', 'write'] },
      currentMs,
    );
    const authHeader = `Bearer ${writeToken.plainToken}`;

    const app = createApp({
      sqlite: db.sqlite,
      storage: envAdapter,
      storageRegistry: registry,
      adminPasswordHash: adminHash,
      sessionSecret: SESSION_SECRET,
      siteBaseUrl: SITE_BASE_URL,
      mountMockS3: false,
      now,
    });

    async function putToPresignedUrl(
      putUrl: string,
      headers: Record<string, string>,
      body: Buffer,
    ): Promise<void> {
      const parsed = new URL(putUrl);
      const targetApp = parsed.origin === ENV_BASE_URL ? envMockApp : bMockApp;
      const res = await targetApp.request(`${parsed.pathname}${parsed.search}`, {
        method: 'PUT',
        headers,
        body: new Uint8Array(body),
      });
      expect(res.status).toBe(200);
    }

    async function uploadImage(
      png: Buffer,
      meta: { readonly title: string; readonly visibility?: 'private' | 'public' },
    ): Promise<{ readonly id: string; readonly thumbUrl: string; readonly displayUrl: string }> {
      const initRes = await app.request('/api/v1/uploads/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader },
        body: JSON.stringify({
          sha256: sha256Hex(png),
          mimeType: 'image/png',
          sizeBytes: png.byteLength,
          title: meta.title,
          visibility: meta.visibility ?? 'private',
        }),
      });
      expect(initRes.status).toBe(200);
      const initBody = (await initRes.json()) as {
        status: string;
        uploadId: string;
        putUrl: string;
        requiredHeaders: Record<string, string>;
      };
      expect(initBody.status).toBe('upload_required');
      await putToPresignedUrl(initBody.putUrl, initBody.requiredHeaders, png);

      const completeRes = await app.request('/api/v1/uploads/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader },
        body: JSON.stringify({ uploadId: initBody.uploadId }),
      });
      expect(completeRes.status).toBe(201);
      const completeBody = (await completeRes.json()) as {
        media: { id: string; thumbUrl: string; displayUrl: string };
      };
      return completeBody.media;
    }

    function activateProfile(target: 'env' | 'b'): void {
      db.sqlite.prepare('UPDATE storage_profiles SET is_active = 0').run();
      if (target === 'b') {
        db.sqlite
          .prepare('UPDATE storage_profiles SET is_active = 1 WHERE id = ?')
          .run(profileBId);
      }
      registry.reload();
    }

    return {
      app,
      db,
      envAdapter,
      profileBAdapter,
      profileBId,
      registry,
      authHeader,
      putToPresignedUrl,
      uploadImage,
      activateProfile,
      now,
      advanceMs(delta: number) {
        currentMs += delta;
      },
    };
  }

  it('keeps media objects, signed URLs, public URLs, cross-profile collection covers, public sync, and permanent delete isolated per profile', async () => {
    const h = await setupMultiProfileApp();

    // 1. Upload image A on env, switch active to B, upload image C on B
    const pngA = await makePng(20, 80, 220);
    const pngC = await makePng(220, 80, 20);

    const mediaA = await h.uploadImage(pngA, { title: 'Image A on Env' });
    h.advanceMs(1000);
    h.activateProfile('b');
    const mediaC = await h.uploadImage(pngC, { title: 'Image C on B' });

    const rowA = h.db.db.select().from(media).where(eq(media.id, mediaA.id)).get()!;
    const rowC = h.db.db.select().from(media).where(eq(media.id, mediaC.id)).get()!;
    expect(rowA.storageProfileId).toBeNull();
    expect(rowC.storageProfileId).toBe(h.profileBId);

    // Objects of A exist ONLY in env; objects of C exist ONLY in B
    for (const key of [rowA.originalKey, rowA.thumbKey, rowA.displayKey]) {
      expect((await h.envAdapter.headObject('private', key)).exists).toBe(true);
      expect((await h.profileBAdapter.headObject('private', key)).exists).toBe(false);
    }
    for (const key of [rowC.originalKey, rowC.thumbKey, rowC.displayKey]) {
      expect((await h.profileBAdapter.headObject('private', key)).exists).toBe(true);
      expect((await h.envAdapter.headObject('private', key)).exists).toBe(false);
    }

    // 2. Admin detail signed URLs route to each media item's own profile
    const detailA = (await (
      await h.app.request(`/api/v1/media/${mediaA.id}`, {
        headers: { Authorization: h.authHeader },
      })
    ).json()) as { media: { thumbUrl: string; displayUrl: string; originalUrl: string } };
    const detailC = (await (
      await h.app.request(`/api/v1/media/${mediaC.id}`, {
        headers: { Authorization: h.authHeader },
      })
    ).json()) as { media: { thumbUrl: string; displayUrl: string; originalUrl: string } };

    expect(detailA.media.thumbUrl.startsWith(ENV_BASE_URL)).toBe(true);
    expect(detailA.media.originalUrl.startsWith(ENV_BASE_URL)).toBe(true);
    expect(detailC.media.thumbUrl.startsWith(B_BASE_URL)).toBe(true);
    expect(detailC.media.originalUrl.startsWith(B_BASE_URL)).toBe(true);

    // 3. Make both A and C public -> public buckets sync strictly within each item's own profile
    await h.app.request(`/api/v1/media/${mediaA.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: h.authHeader },
      body: JSON.stringify({ visibility: 'public' }),
    });
    await h.app.request(`/api/v1/media/${mediaC.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: h.authHeader },
      body: JSON.stringify({ visibility: 'public' }),
    });

    expect((await h.envAdapter.headObject('public', rowA.thumbKey)).exists).toBe(true);
    expect((await h.profileBAdapter.headObject('public', rowA.thumbKey)).exists).toBe(false);
    expect((await h.profileBAdapter.headObject('public', rowC.thumbKey)).exists).toBe(true);
    expect((await h.envAdapter.headObject('public', rowC.thumbKey)).exists).toBe(false);

    // Public wall returns each item's own publicBaseUrl prefix
    const wallBody = (await (await h.app.request('/api/v1/public/wall')).json()) as {
      items: Array<{ id: string; thumbUrl: string; displayUrl: string }>;
    };
    const wallA = wallBody.items.find((item) => item.id === mediaA.id)!;
    const wallC = wallBody.items.find((item) => item.id === mediaC.id)!;
    expect(wallA.thumbUrl.startsWith(ENV_PUBLIC_BASE_URL)).toBe(true);
    expect(wallA.displayUrl.startsWith(ENV_PUBLIC_BASE_URL)).toBe(true);
    expect(wallC.thumbUrl.startsWith(B_PUBLIC_BASE_URL)).toBe(true);
    expect(wallC.displayUrl.startsWith(B_PUBLIC_BASE_URL)).toBe(true);

    // 4. Cross-profile collection cover: create public collection with cover from env while active is B,
    //    and another collection whose cover is C while active is switched back to env.
    const colEnvCoverRes = await h.app.request('/api/v1/collections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: h.authHeader },
      body: JSON.stringify({
        name: 'Env Cover Album',
        slug: 'env-cover-album',
        visibility: 'public',
        coverMediaId: mediaA.id,
      }),
    });
    expect(colEnvCoverRes.status).toBe(201);
    const colEnvCover = (await colEnvCoverRes.json()) as {
      collection: { id: string; coverThumbUrl: string };
    };
    expect(colEnvCover.collection.coverThumbUrl.startsWith(ENV_BASE_URL)).toBe(true);

    h.activateProfile('env');
    const colBCoverRes = await h.app.request('/api/v1/collections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: h.authHeader },
      body: JSON.stringify({
        name: 'B Cover Album',
        slug: 'b-cover-album',
        visibility: 'public',
        coverMediaId: mediaC.id,
      }),
    });
    expect(colBCoverRes.status).toBe(201);
    const colBCover = (await colBCoverRes.json()) as {
      collection: { id: string; coverThumbUrl: string };
    };
    expect(colBCover.collection.coverThumbUrl.startsWith(B_BASE_URL)).toBe(true);

    // Public collections & OG HTML also route cover URLs to the cover media's own profile
    const pubCols = (await (await h.app.request('/api/v1/public/collections')).json()) as {
      items: Array<{ slug: string; coverThumbUrl: string }>;
    };
    expect(
      pubCols.items.find((c) => c.slug === 'env-cover-album')?.coverThumbUrl.startsWith(
        ENV_PUBLIC_BASE_URL,
      ),
    ).toBe(true);
    expect(
      pubCols.items.find((c) => c.slug === 'b-cover-album')?.coverThumbUrl.startsWith(
        B_PUBLIC_BASE_URL,
      ),
    ).toBe(true);

    const ogHtmlB = await (await h.app.request('/c/b-cover-album')).text();
    expect(ogHtmlB).toContain(B_PUBLIC_BASE_URL);

    // 5. Revoke public visibility on A & C -> public copies removed only from their respective buckets
    await h.app.request(`/api/v1/media/${mediaA.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: h.authHeader },
      body: JSON.stringify({ visibility: 'private' }),
    });
    await h.app.request(`/api/v1/media/${mediaC.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: h.authHeader },
      body: JSON.stringify({ visibility: 'private' }),
    });
    expect((await h.envAdapter.headObject('public', rowA.thumbKey)).exists).toBe(false);
    expect((await h.profileBAdapter.headObject('public', rowC.thumbKey)).exists).toBe(false);

    // 6. Permanently delete C -> deletes ONLY from B, leaving A completely untouched in env
    const delC = await h.app.request(`/api/v1/media/${mediaC.id}?permanent=true`, {
      method: 'DELETE',
      headers: { Authorization: h.authHeader },
    });
    expect(delC.status).toBe(200);
    expect((await h.profileBAdapter.headObject('private', rowC.originalKey)).exists).toBe(false);
    expect((await h.envAdapter.headObject('private', rowA.originalKey)).exists).toBe(true);

    // 7. Re-uploading A's exact sha256 after switching active back to B deduplicates without moving A
    h.activateProfile('b');
    const dedupeRes = await h.app.request('/api/v1/uploads/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: h.authHeader },
      body: JSON.stringify({
        sha256: sha256Hex(pngA),
        mimeType: 'image/png',
        sizeBytes: pngA.byteLength,
        tags: ['still-on-env'],
      }),
    });
    expect(dedupeRes.status).toBe(200);
    const dedupeBody = (await dedupeRes.json()) as {
      status: string;
      media: { id: string; thumbUrl: string };
    };
    expect(dedupeBody.status).toBe('deduplicated');
    expect(dedupeBody.media.id).toBe(mediaA.id);
    expect(dedupeBody.media.thumbUrl.startsWith(ENV_BASE_URL)).toBe(true);
    const rowAAfter = h.db.db.select().from(media).where(eq(media.id, mediaA.id)).get()!;
    expect(rowAAfter.storageProfileId).toBeNull();
    expect((await h.profileBAdapter.headObject('private', rowAAfter.originalKey)).exists).toBe(false);
  });

  it('pins two-phase uploads to the init-time storage profile even when active profile switches before complete', async () => {
    const h = await setupMultiProfileApp();
    const pngMidSwitch = await makePng(40, 180, 120);

    // Active is env when initUpload runs
    const initRes = await h.app.request('/api/v1/uploads/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: h.authHeader },
      body: JSON.stringify({
        sha256: sha256Hex(pngMidSwitch),
        mimeType: 'image/png',
        sizeBytes: pngMidSwitch.byteLength,
        title: 'Pinned to Env',
      }),
    });
    expect(initRes.status).toBe(200);
    const initBody = (await initRes.json()) as {
      uploadId: string;
      putUrl: string;
      requiredHeaders: Record<string, string>;
    };
    expect(initBody.putUrl.startsWith(ENV_BASE_URL)).toBe(true);

    // Switch active profile to B BEFORE the client finishes PUT + complete
    h.activateProfile('b');
    await h.putToPresignedUrl(initBody.putUrl, initBody.requiredHeaders, pngMidSwitch);

    const completeRes = await h.app.request('/api/v1/uploads/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: h.authHeader },
      body: JSON.stringify({ uploadId: initBody.uploadId }),
    });
    expect(completeRes.status).toBe(201);
    const completeBody = (await completeRes.json()) as { media: { id: string; thumbUrl: string } };
    expect(completeBody.media.thumbUrl.startsWith(ENV_BASE_URL)).toBe(true);

    const savedRow = h.db.db.select().from(media).where(eq(media.id, completeBody.media.id)).get()!;
    expect(savedRow.storageProfileId).toBeNull();
    expect((await h.envAdapter.headObject('private', savedRow.originalKey)).exists).toBe(true);
    expect((await h.profileBAdapter.headObject('private', savedRow.originalKey)).exists).toBe(false);

    // Reverse direction: init on B, switch back to env, then complete -> stays on B
    const pngReverse = await makePng(180, 40, 120);
    const initBRes = await h.app.request('/api/v1/uploads/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: h.authHeader },
      body: JSON.stringify({
        sha256: sha256Hex(pngReverse),
        mimeType: 'image/png',
        sizeBytes: pngReverse.byteLength,
        title: 'Pinned to B',
      }),
    });
    const initBBody = (await initBRes.json()) as {
      uploadId: string;
      putUrl: string;
      requiredHeaders: Record<string, string>;
    };
    expect(initBBody.putUrl.startsWith(B_BASE_URL)).toBe(true);

    h.activateProfile('env');
    await h.putToPresignedUrl(initBBody.putUrl, initBBody.requiredHeaders, pngReverse);

    const completeBRes = await h.app.request('/api/v1/uploads/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: h.authHeader },
      body: JSON.stringify({ uploadId: initBBody.uploadId }),
    });
    expect(completeBRes.status).toBe(201);
    const completeBBody = (await completeBRes.json()) as { media: { id: string; thumbUrl: string } };
    expect(completeBBody.media.thumbUrl.startsWith(B_BASE_URL)).toBe(true);

    const savedRowB = h.db.db.select().from(media).where(eq(media.id, completeBBody.media.id)).get()!;
    expect(savedRowB.storageProfileId).toBe(h.profileBId);
    expect((await h.profileBAdapter.headObject('private', savedRowB.originalKey)).exists).toBe(true);
    expect((await h.envAdapter.headObject('private', savedRowB.originalKey)).exists).toBe(false);
  });

  it('purges expired staging uploads and expired trashed media from their respective storage profiles during daily maintenance', async () => {
    const h = await setupMultiProfileApp();
    const MS_PER_DAY = 86_400_000;

    // Seed trashed media on env and on B
    const mediaEnv = await h.uploadImage(await makePng(10, 20, 30), { title: 'Trash Env' });
    h.activateProfile('b');
    const mediaB = await h.uploadImage(await makePng(30, 20, 10), { title: 'Trash B' });

    const rowEnv = h.db.db.select().from(media).where(eq(media.id, mediaEnv.id)).get()!;
    const rowB = h.db.db.select().from(media).where(eq(media.id, mediaB.id)).get()!;

    const oldDeletedAt = h.now() - 31 * MS_PER_DAY;
    h.db.sqlite.prepare('UPDATE media SET deleted_at = ? WHERE id IN (?, ?)').run(
      oldDeletedAt,
      mediaEnv.id,
      mediaB.id,
    );

    // Seed expired upload sessions on env and on B with orphan staging objects
    await h.envAdapter.putObject('private', 'staging/up_exp_env', Buffer.from('ENV_STG'), 'image/png');
    await h.profileBAdapter.putObject('private', 'staging/up_exp_b', Buffer.from('B_STG'), 'image/png');
    h.db.db
      .insert(uploads)
      .values([
        {
          id: 'up_exp_env',
          sha256: 'a'.repeat(64),
          sizeBytes: 7,
          mimeType: 'image/png',
          storageProfileId: null,
          createdAt: h.now() - 3_600_000,
          expiresAt: h.now() - 1000,
        },
        {
          id: 'up_exp_b',
          sha256: 'b'.repeat(64),
          sizeBytes: 5,
          mimeType: 'image/png',
          storageProfileId: h.profileBId,
          createdAt: h.now() - 3_600_000,
          expiresAt: h.now() - 1000,
        },
      ])
      .run();

    const report = await runDailyMaintenance({
      sqlite: h.db.sqlite,
      storage: h.registry,
      now: h.now,
    });

    expect(report).toEqual({
      purgedTrashCount: 2,
      purgedUploadsCount: 2,
      purgedSessionsCount: 0,
      reconciledPublicCount: 0,
      failedTrashMediaIds: [],
      failedUploadIds: [],
      failedReconcileIds: [],
    });

    expect((await h.envAdapter.headObject('private', rowEnv.originalKey)).exists).toBe(false);
    expect((await h.profileBAdapter.headObject('private', rowB.originalKey)).exists).toBe(false);
    expect((await h.envAdapter.headObject('private', 'staging/up_exp_env')).exists).toBe(false);
    expect((await h.profileBAdapter.headObject('private', 'staging/up_exp_b')).exists).toBe(false);
  });
});
