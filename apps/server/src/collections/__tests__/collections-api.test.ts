import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';

import { createApiToken, type AuthEnv } from '../../auth/index.js';
import { collectionMedia, createDatabase, media, mediaTags, tags } from '../../db/index.js';
import { LocalS3MockAdapter, singleStorageRouter } from '../../storage/index.js';
import { createCollectionRoutes } from '../index.js';

const tempDirs: string[] = [];

function removeTempTree(dirPath: string): void {
  if (!existsSync(dirPath)) {
    return;
  }
  for (const entry of readdirSync(dirPath)) {
    const fullPath = path.join(dirPath, entry);
    if (statSync(fullPath).isDirectory()) {
      removeTempTree(fullPath);
    } else {
      unlinkSync(fullPath);
    }
  }
  rmdirSync(dirPath);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      removeTempTree(dir);
    }
  }
});

describe('Collections & Tags Admin API with public R2 sync revocation', () => {
  it('supports collection CRUD, slug conflict 409, tags count excluding trash, and revokes/preserves public objects accurately on visibility change or delete', async () => {
    const rootDir = mkdtempSync(path.join(os.tmpdir(), 'shizuku-col-api-'));
    tempDirs.push(rootDir);

    const nowMs = 1_764_691_200_000;
    const now = () => nowMs;
    const dbHandle = createDatabase(':memory:');
    const storage = new LocalS3MockAdapter({
      rootDir,
      baseUrl: 'http://127.0.0.1:4190',
      signingSecret: 'col-api-secret',
      now,
    });

    const readToken = createApiToken(dbHandle.sqlite, { name: 'Read', scopes: ['read'] }, nowMs);
    const writeToken = createApiToken(
      dbHandle.sqlite,
      { name: 'Write', scopes: ['read', 'write'] },
      nowMs,
    );
    const readAuth = `Bearer ${readToken.plainToken}`;
    const writeAuth = `Bearer ${writeToken.plainToken}`;

    const app = new Hono<AuthEnv>();
    app.route(
      '/',
      createCollectionRoutes({
        sqlite: dbHandle.sqlite,
        storage: singleStorageRouter(storage),
        auth: { sqlite: dbHandle.sqlite, sessionSecret: 'col-secret-1234567890', now },
        now,
      }),
    );

    try {
      // Seed two private images and one trashed image
      for (const [id, deletedAt] of [
        ['m_only_a', null],
        ['m_both_ab', null],
        ['m_trashed', nowMs],
      ] as const) {
        await storage.putObject('private', `originals/2026/12/${id}.png`, Buffer.from('ORIG'), 'image/png');
        await storage.putObject('private', `thumbs/2026/12/${id}_640.webp`, Buffer.from('THUMB'), 'image/webp');
        await storage.putObject('private', `display/2026/12/${id}_1920.webp`, Buffer.from('DISP'), 'image/webp');
        dbHandle.db
          .insert(media)
          .values({
            id,
            sha256: createHash('sha256').update(id).digest('hex'),
            mediaType: 'image',
            mimeType: 'image/png',
            sizeBytes: 100,
            width: 800,
            height: 600,
            originalKey: `originals/2026/12/${id}.png`,
            displayKey: `display/2026/12/${id}_1920.webp`,
            thumbKey: `thumbs/2026/12/${id}_640.webp`,
            thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
            visibility: 'private',
            publicSynced: 0,
            createdAt: nowMs,
            updatedAt: nowMs,
            deletedAt,
          })
          .run();
      }

      dbHandle.db.insert(tags).values({ id: 't1', name: '壁纸', createdAt: nowMs }).run();
      dbHandle.db
        .insert(mediaTags)
        .values([
          { mediaId: 'm_only_a', tagId: 't1' },
          { mediaId: 'm_trashed', tagId: 't1' },
        ])
        .run();

      // Read token cannot create collection (403)
      expect(
        (
          await app.request('/api/v1/collections', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: readAuth },
            body: JSON.stringify({ name: 'Blocked' }),
          })
        ).status,
      ).toBe(403);

      // Create Collection A (private initially) and Collection B (public)
      const createA = await app.request('/api/v1/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: writeAuth },
        body: JSON.stringify({ name: 'Collection A', slug: 'col-a', visibility: 'private' }),
      });
      expect(createA.status).toBe(201);
      const colA = ((await createA.json()) as { collection: { id: string } }).collection;

      // Duplicate slug returns 409 CONFLICT
      const dupSlug = await app.request('/api/v1/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: writeAuth },
        body: JSON.stringify({ name: 'Another', slug: 'col-a' }),
      });
      expect(dupSlug.status).toBe(409);

      const createB = await app.request('/api/v1/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: writeAuth },
        body: JSON.stringify({ name: 'Collection B', slug: 'col-b', visibility: 'public' }),
      });
      expect(createB.status).toBe(201);
      const colB = ((await createB.json()) as { collection: { id: string } }).collection;

      // Link m_only_a -> colA; m_both_ab -> colA + colB; m_trashed -> colA
      dbHandle.db
        .insert(collectionMedia)
        .values([
          { collectionId: colA.id, mediaId: 'm_only_a', addedAt: nowMs },
          { collectionId: colA.id, mediaId: 'm_both_ab', addedAt: nowMs },
          { collectionId: colA.id, mediaId: 'm_trashed', addedAt: nowMs },
          { collectionId: colB.id, mediaId: 'm_both_ab', addedAt: nowMs },
        ])
        .run();

      // Switch Collection A to public -> syncs m_only_a & m_both_ab into public bucket (not m_trashed!)
      const makeAPublic = await app.request(`/api/v1/collections/${colA.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: writeAuth },
        body: JSON.stringify({ visibility: 'public' }),
      });
      expect(makeAPublic.status).toBe(200);
      expect((await storage.headObject('public', 'thumbs/2026/12/m_only_a_640.webp')).exists).toBe(
        true,
      );
      expect((await storage.headObject('public', 'thumbs/2026/12/m_both_ab_640.webp')).exists).toBe(
        true,
      );
      expect((await storage.headObject('public', 'thumbs/2026/12/m_trashed_640.webp')).exists).toBe(
        false,
      );

      // GET /api/v1/collections counts only non-deleted media (colA has 2, not 3)
      const listCols = (await (
        await app.request('/api/v1/collections', { headers: { Authorization: readAuth } })
      ).json()) as { items: Array<{ id: string; mediaCount: number; coverThumbUrl: string | null }> };
      const colAEntry = listCols.items.find((c) => c.id === colA.id);
      expect(colAEntry?.mediaCount).toBe(2);
      expect(colAEntry?.coverThumbUrl).toBeTruthy();

      // Switch Collection A back to private -> revokes m_only_a, but keeps m_both_ab (still in public colB)
      const makeAPrivate = await app.request(`/api/v1/collections/${colA.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: writeAuth },
        body: JSON.stringify({ visibility: 'private' }),
      });
      expect(makeAPrivate.status).toBe(200);
      expect((await storage.headObject('public', 'thumbs/2026/12/m_only_a_640.webp')).exists).toBe(
        false,
      );
      expect((await storage.headObject('public', 'thumbs/2026/12/m_both_ab_640.webp')).exists).toBe(
        true,
      );

      // Delete public Collection B -> immediately revokes m_both_ab from public bucket!
      const deleteB = await app.request(`/api/v1/collections/${colB.id}`, {
        method: 'DELETE',
        headers: { Authorization: writeAuth },
      });
      expect(deleteB.status).toBe(200);
      expect((await storage.headObject('public', 'thumbs/2026/12/m_both_ab_640.webp')).exists).toBe(
        false,
      );
      expect(
        (await storage.headObject('public', 'display/2026/12/m_both_ab_1920.webp')).exists,
      ).toBe(false);

      // GET /api/v1/tags counts only non-deleted media (1, excluding m_trashed)
      const tagsRes = await app.request('/api/v1/tags', { headers: { Authorization: readAuth } });
      expect(tagsRes.status).toBe(200);
      expect(await tagsRes.json()).toEqual({
        items: [{ id: 't1', name: '壁纸', mediaCount: 1 }],
      });
    } finally {
      dbHandle.close();
    }
  });
});
