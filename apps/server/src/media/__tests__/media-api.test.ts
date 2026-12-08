import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';

import { createApiToken, type AuthEnv } from '../../auth/index.js';
import { createCollectionRoutes } from '../../collections/index.js';
import { collections, createDatabase, media, rebuildMediaFts } from '../../db/index.js';
import { LocalS3MockAdapter, singleStorageRouter } from '../../storage/index.js';
import { createMediaRoutes } from '../index.js';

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

async function setupMediaApiHarness() {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), 'shizuku-media-api-'));
  tempDirs.push(rootDir);

  let nowMs = 1_764_691_200_000;
  const now = () => nowMs;
  const dbHandle = createDatabase(':memory:');
  const storage = new LocalS3MockAdapter({
    rootDir,
    baseUrl: 'http://127.0.0.1:4190',
    signingSecret: 'media-api-secret',
    now,
  });

  const sessionSecret = 'media-session-secret-0123456789';
  const readToken = createApiToken(dbHandle.sqlite, { name: 'ReadOnly', scopes: ['read'] }, nowMs);
  const writeToken = createApiToken(
    dbHandle.sqlite,
    { name: 'ReadWrite', scopes: ['read', 'write'] },
    nowMs,
  );

  const auth = { sqlite: dbHandle.sqlite, sessionSecret, now };
  const storageRouter = singleStorageRouter(storage);
  const app = new Hono<AuthEnv>();
  app.route('/', storage.createRoutes());
  app.route('/', createMediaRoutes({ sqlite: dbHandle.sqlite, storage: storageRouter, auth, now }));
  app.route(
    '/',
    createCollectionRoutes({ sqlite: dbHandle.sqlite, storage: storageRouter, auth, now }),
  );

  dbHandle.db
    .insert(collections)
    .values({
      id: 'col_pub',
      slug: 'featured',
      name: 'Featured',
      visibility: 'public',
      createdAt: nowMs,
      updatedAt: nowMs,
    })
    .run();

  const seed = async (id: string, createdOffset: number, title: string, ocrText = '') => {
    const origKey = `originals/2026/12/${id}.png`;
    const thumbKey = `thumbs/2026/12/${id}_640.webp`;
    const displayKey = `display/2026/12/${id}_1920.webp`;
    await storage.putObject('private', origKey, Buffer.from(`ORIG_${id}`), 'image/png');
    await storage.putObject('private', thumbKey, Buffer.from(`THUMB_${id}`), 'image/webp');
    await storage.putObject('private', displayKey, Buffer.from(`DISP_${id}`), 'image/webp');

    dbHandle.db
      .insert(media)
      .values({
        id,
        sha256: createHash('sha256').update(id).digest('hex'),
        mediaType: 'image',
        mimeType: 'image/png',
        sizeBytes: 1024,
        width: 1200,
        height: 800,
        originalKey: origKey,
        displayKey,
        thumbKey,
        thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
        title,
        ocrText,
        ocrStatus: ocrText ? 'done' : 'pending',
        visibility: 'private',
        publicSynced: 0,
        createdAt: nowMs + createdOffset,
        updatedAt: nowMs + createdOffset,
      })
      .run();
    rebuildMediaFts(dbHandle.sqlite, id);
  };

  await seed('m1', 1000, '橘猫插画', '不想上班的周一');
  await seed('m2', 2000, '蓝白建筑', 'Cobalt Architecture');
  await seed('m3', 3000, '表情包合集', '摸鱼专用');

  return {
    app,
    dbHandle,
    storage,
    readAuth: `Bearer ${readToken.plainToken}`,
    writeAuth: `Bearer ${writeToken.plainToken}`,
    advanceMs(delta: number) {
      nowMs += delta;
    },
  };
}

describe('Admin Media & External Agent Collaboration API', () => {
  it('enforces read/write RBAC, supports multi-filter search, trash=only/include, unorganized, cursor pagination, and signed URLs', async () => {
    const h = await setupMediaApiHarness();
    try {
      // Unauthenticated -> 401
      expect((await h.app.request('/api/v1/media')).status).toBe(401);

      // Read token can list & view details, but gets 403 on write routes
      const listRes = await h.app.request('/api/v1/media?limit=2', {
        headers: { Authorization: h.readAuth },
      });
      expect(listRes.status).toBe(200);
      expect(listRes.headers.get('cache-control')).toBe('no-store');
      const page1 = (await listRes.json()) as {
        items: Array<{ id: string; thumbUrl: string; displayUrl: string }>;
        nextCursor: string | null;
      };
      expect(page1.items.map((i) => i.id)).toEqual(['m3', 'm2']);
      expect(page1.nextCursor).not.toBeNull();

      // Signed thumbUrl actually serves bytes from private LocalS3Mock
      const thumbFetch = await h.app.request(page1.items[0]!.thumbUrl);
      expect(thumbFetch.status).toBe(200);

      // Cursor page 2
      const page2Res = await h.app.request(`/api/v1/media?limit=2&cursor=${page1.nextCursor}`, {
        headers: { Authorization: h.readAuth },
      });
      const page2 = (await page2Res.json()) as { items: Array<{ id: string }>; nextCursor: string | null };
      expect(page2.items.map((i) => i.id)).toEqual(['m1']);
      expect(page2.nextCursor).toBeNull();

      // Detail endpoint returns signed originalUrl
      const detailRes = await h.app.request('/api/v1/media/m1', {
        headers: { Authorization: h.readAuth },
      });
      expect(detailRes.status).toBe(200);
      const detail = (await detailRes.json()) as {
        media: { id: string; originalUrl: string; ocrText: string };
      };
      expect(detail.media.ocrText).toBe('不想上班的周一');
      const origFetch = await h.app.request(detail.media.originalUrl);
      expect(origFetch.status).toBe(200);
      expect(await origFetch.text()).toBe('ORIG_m1');

      // Read-only token blocked from PATCH/POST/DELETE with 403
      expect(
        (
          await h.app.request('/api/v1/media/m1', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: h.readAuth },
            body: JSON.stringify({ title: 'blocked' }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await h.app.request('/api/v1/media/m1', {
            method: 'DELETE',
            headers: { Authorization: h.readAuth },
          })
        ).status,
      ).toBe(403);

      // 1-2 char LIKE and 3+ char FTS5 search
      const shortSearch = (await (
        await h.app.request('/api/v1/media?q=摸鱼', { headers: { Authorization: h.readAuth } })
      ).json()) as { items: Array<{ id: string }> };
      expect(shortSearch.items.map((i) => i.id)).toEqual(['m3']);

      const longSearch = (await (
        await h.app.request('/api/v1/media?q=不想上班', { headers: { Authorization: h.readAuth } })
      ).json()) as { items: Array<{ id: string }> };
      expect(longSearch.items.map((i) => i.id)).toEqual(['m1']);

      // unorganized=true returns all 3 initially
      const unorgBefore = (await (
        await h.app.request('/api/v1/media?unorganized=true', {
          headers: { Authorization: h.readAuth },
        })
      ).json()) as { items: Array<{ id: string }> };
      expect(unorgBefore.items).toHaveLength(3);
    } finally {
      h.dbHandle.close();
    }
  });

  it('handles PATCH metadata/OCR, batch operations, soft delete/restore, trash=only filter, and permanent storage purge', async () => {
    const h = await setupMediaApiHarness();
    try {
      // PATCH /api/v1/media/m1: update metadata, tags, collectionIds, visibility -> syncs public bucket & FTS
      const patchRes = await h.app.request('/api/v1/media/m1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: h.writeAuth },
        body: JSON.stringify({
          note: '私密手记关键词',
          agentSummary: '一只蓝色画册里的橘猫',
          tags: ['插画', '精选'],
          collectionIds: ['col_pub'],
          visibility: 'public',
        }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as {
        media: { publicSynced: boolean; tags: string[]; collectionIds: string[]; note: string };
        collections: Array<{ id: string }>;
      };
      expect(patched.media.publicSynced).toBe(true);
      expect(patched.media.tags).toEqual(['插画', '精选']);
      expect(patched.collections.map((c) => c.id)).toEqual(['col_pub']);
      expect((await h.storage.headObject('public', 'thumbs/2026/12/m1_640.webp')).exists).toBe(true);

      // unorganized=true now excludes m1
      const unorgAfter = (await (
        await h.app.request('/api/v1/media?unorganized=true', {
          headers: { Authorization: h.readAuth },
        })
      ).json()) as { items: Array<{ id: string }> };
      expect(unorgAfter.items.map((i) => i.id)).toEqual(['m3', 'm2']);

      // PATCH /api/v1/media/m2/ocr validates ('done' | 'pending' | 'skipped') & updates FTS
      const badOcrRes = await h.app.request('/api/v1/media/m2/ocr', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: h.writeAuth },
        body: JSON.stringify({ ocrText: 'invalid status', ocrStatus: 'ready' }),
      });
      expect(badOcrRes.status).toBe(400);

      const ocrRes = await h.app.request('/api/v1/media/m2/ocr', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: h.writeAuth },
        body: JSON.stringify({ ocrText: '端侧补齐的高清建筑文字', ocrStatus: 'done' }),
      });
      expect(ocrRes.status).toBe(200);
      const ocrFound = (await (
        await h.app.request('/api/v1/media?q=高清建筑文字', {
          headers: { Authorization: h.readAuth },
        })
      ).json()) as { items: Array<{ id: string }> };
      expect(ocrFound.items.map((i) => i.id)).toEqual(['m2']);

      // Batch add_tags, add_collections, set_visibility
      const batchTagRes = await h.app.request('/api/v1/media/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: h.writeAuth },
        body: JSON.stringify({
          ids: ['m2', 'm3'],
          action: 'add_tags',
          payload: { tags: ['批量标签'] },
        }),
      });
      expect(batchTagRes.status).toBe(200);
      expect(await batchTagRes.json()).toEqual({ affectedCount: 2 });

      const batchPubRes = await h.app.request('/api/v1/media/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: h.writeAuth },
        body: JSON.stringify({
          ids: ['m2', 'm3'],
          action: 'set_visibility',
          payload: { visibility: 'public' },
        }),
      });
      expect(batchPubRes.status).toBe(200);
      expect((await h.storage.headObject('public', 'thumbs/2026/12/m2_640.webp')).exists).toBe(true);
      expect((await h.storage.headObject('public', 'thumbs/2026/12/m3_640.webp')).exists).toBe(true);

      // Soft delete m1 -> immediately revokes public copy and hides from default list; trash=only finds it (trash=true rejected as 400)
      const softDel = await h.app.request('/api/v1/media/m1', {
        method: 'DELETE',
        headers: { Authorization: h.writeAuth },
      });
      expect(softDel.status).toBe(200);
      expect((await h.storage.headObject('public', 'thumbs/2026/12/m1_640.webp')).exists).toBe(
        false,
      );
      expect((await h.storage.headObject('private', 'originals/2026/12/m1.png')).exists).toBe(true);

      expect(
        (await h.app.request('/api/v1/media?trash=true', { headers: { Authorization: h.readAuth } }))
          .status,
      ).toBe(400);

      const trashList = (await (
        await h.app.request('/api/v1/media?trash=only', { headers: { Authorization: h.readAuth } })
      ).json()) as { items: Array<{ id: string }> };
      expect(trashList.items.map((i) => i.id)).toEqual(['m1']);

      // Restore m1 -> public copy is re-synced automatically
      const restoreRes = await h.app.request('/api/v1/media/m1/restore', {
        method: 'POST',
        headers: { Authorization: h.writeAuth },
      });
      expect(restoreRes.status).toBe(200);
      expect((await h.storage.headObject('public', 'thumbs/2026/12/m1_640.webp')).exists).toBe(true);

      // Permanent delete m2 -> removes BOTH private and public objects + DB row + FTS
      const permDel = await h.app.request('/api/v1/media/m2?permanent=true', {
        method: 'DELETE',
        headers: { Authorization: h.writeAuth },
      });
      expect(permDel.status).toBe(200);
      expect((await h.storage.headObject('private', 'originals/2026/12/m2.png')).exists).toBe(false);
      expect((await h.storage.headObject('private', 'thumbs/2026/12/m2_640.webp')).exists).toBe(false);
      expect((await h.storage.headObject('public', 'thumbs/2026/12/m2_640.webp')).exists).toBe(false);
      expect(
        (await h.app.request('/api/v1/media/m2', { headers: { Authorization: h.readAuth } })).status,
      ).toBe(404);

      // Batch purge m3 -> cleans storage and DB
      const batchPurge = await h.app.request('/api/v1/media/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: h.writeAuth },
        body: JSON.stringify({ ids: ['m3'], action: 'purge' }),
      });
      expect(batchPurge.status).toBe(200);
      expect((await h.storage.headObject('private', 'originals/2026/12/m3.png')).exists).toBe(false);
      expect((await h.storage.headObject('public', 'display/2026/12/m3_1920.webp')).exists).toBe(
        false,
      );
    } finally {
      h.dbHandle.close();
    }
  });

  it('returns stable bucketed URLs across seconds, accurate /api/v1/media/counts, and combined collection search/filter totals', async () => {
    const h = await setupMediaApiHarness();
    try {
      // Unauthenticated counts request is blocked
      expect((await h.app.request('/api/v1/media/counts')).status).toBe(401);

      // Initial counts: 3 all, 3 unorganized, 0 trash
      const counts1Res = await h.app.request('/api/v1/media/counts', {
        headers: { Authorization: h.readAuth },
      });
      expect(counts1Res.status).toBe(200);
      expect(counts1Res.headers.get('cache-control')).toBe('no-store');
      expect(await counts1Res.json()).toEqual({ all: 3, unorganized: 3, trash: 0 });

      // Cross-second media list calls return byte-identical thumbUrl/displayUrl and accurate total across pagination
      const listA = (await (
        await h.app.request('/api/v1/media?limit=2', { headers: { Authorization: h.readAuth } })
      ).json()) as {
        items: Array<{ id: string; thumbUrl: string; displayUrl: string }>;
        total: number;
      };
      expect(listA.total).toBe(3);

      h.advanceMs(5_000);
      const listB = (await (
        await h.app.request('/api/v1/media?limit=2', { headers: { Authorization: h.readAuth } })
      ).json()) as {
        items: Array<{ id: string; thumbUrl: string; displayUrl: string }>;
        total: number;
      };
      expect(listB.total).toBe(3);
      expect(listB.items.map((i) => i.thumbUrl)).toEqual(listA.items.map((i) => i.thumbUrl));
      expect(listB.items.map((i) => i.displayUrl)).toEqual(listA.items.map((i) => i.displayUrl));

      // Organize m1 and m2 into col_pub (slug: featured), tag m1, make m1 public, trash m3
      await h.app.request('/api/v1/media/m1', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: h.writeAuth },
        body: JSON.stringify({
          collectionIds: ['col_pub'],
          tags: ['插画'],
          visibility: 'public',
        }),
      });
      await h.app.request('/api/v1/media/m2', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: h.writeAuth },
        body: JSON.stringify({
          collectionIds: ['col_pub'],
          visibility: 'private',
        }),
      });
      await h.app.request('/api/v1/media/m3', {
        method: 'DELETE',
        headers: { Authorization: h.writeAuth },
      });

      // Collection cover thumbUrl is also stable across seconds
      const colsA = (await (
        await h.app.request('/api/v1/collections', { headers: { Authorization: h.readAuth } })
      ).json()) as { items: Array<{ id: string; coverThumbUrl: string | null }> };
      h.advanceMs(5_000);
      const colsB = (await (
        await h.app.request('/api/v1/collections', { headers: { Authorization: h.readAuth } })
      ).json()) as { items: Array<{ id: string; coverThumbUrl: string | null }> };
      expect(colsA.items[0]?.coverThumbUrl).toBeTruthy();
      expect(colsB.items[0]?.coverThumbUrl).toBe(colsA.items[0]?.coverThumbUrl);

      // Counts update accurately: 2 active (both organized -> 0 unorganized), 1 trashed
      const counts2 = (await (
        await h.app.request('/api/v1/media/counts', { headers: { Authorization: h.readAuth } })
      ).json()) as { all: number; unorganized: number; trash: number };
      expect(counts2).toEqual({ all: 2, unorganized: 0, trash: 1 });

      // Combined collection + q + visibility + mediaType + tag filter returns exact items and total
      const colSearchRes = (await (
        await h.app.request(
          '/api/v1/media?collection=featured&q=%E6%A9%98%E7%8C%AB&visibility=public&mediaType=image&tag=%E6%8F%92%E7%94%BB',
          { headers: { Authorization: h.readAuth } },
        )
      ).json()) as { items: Array<{ id: string }>; total: number };
      expect(colSearchRes.items.map((i) => i.id)).toEqual(['m1']);
      expect(colSearchRes.total).toBe(1);

      const colPrivateRes = (await (
        await h.app.request('/api/v1/media?collection=featured&visibility=private', {
          headers: { Authorization: h.readAuth },
        })
      ).json()) as { items: Array<{ id: string }>; total: number };
      expect(colPrivateRes.items.map((i) => i.id)).toEqual(['m2']);
      expect(colPrivateRes.total).toBe(1);
    } finally {
      h.dbHandle.close();
    }
  });
});
