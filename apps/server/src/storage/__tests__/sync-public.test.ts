import { existsSync, mkdtempSync, readdirSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { PUBLIC_CACHE_CONTROL } from '@shizuku/shared';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import { collectionMedia, collections, createDatabase, media } from '../../db/index.js';
import {
  LocalS3MockAdapter,
  isMediaEffectivelyPublic,
  reconcileStalePublicObjects,
  singleStorageRouter,
  syncPublicObjects,
  type StorageAdapter,
} from '../index.js';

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

async function setupFixture() {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), 'shizuku-sync-test-'));
  tempDirs.push(rootDir);

  const dbHandle = createDatabase(':memory:');
  const storage = new LocalS3MockAdapter({
    rootDir,
    baseUrl: 'http://127.0.0.1:4190',
    signingSecret: 'sync-secret',
  });

  const now = 1_764_691_200_000;
  const originalKey = 'originals/2026/12/m1.png';
  const thumbKey = 'thumbs/2026/12/m1_640.webp';
  const displayKey = 'display/2026/12/m1_1920.webp';

  await storage.putObject('private', originalKey, Buffer.from('RAW_ORIGINAL_BYTES'), 'image/png');
  await storage.putObject('private', thumbKey, Buffer.from('THUMB_WEBP_BYTES'), 'image/webp');
  await storage.putObject('private', displayKey, Buffer.from('DISPLAY_WEBP_BYTES'), 'image/webp');

  dbHandle.db
    .insert(media)
    .values({
      id: 'm1',
      sha256: 'c'.repeat(64),
      mediaType: 'image',
      mimeType: 'image/png',
      sizeBytes: 18,
      width: 1200,
      height: 800,
      originalKey,
      displayKey,
      thumbKey,
      thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
      visibility: 'private',
      publicSynced: 0,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  dbHandle.db
    .insert(collections)
    .values([
      {
        id: 'col_a',
        slug: 'public-a',
        name: 'Public A',
        visibility: 'public',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'col_b',
        slug: 'public-b',
        name: 'Public B',
        visibility: 'public',
        createdAt: now,
        updatedAt: now,
      },
    ])
    .run();

  return { dbHandle, storage, originalKey, thumbKey, displayKey, now };
}

describe('syncPublicObjects idempotency, multi-collection overlap, and failure safety', () => {
  it('syncs and revokes derivatives across single toggle, overlapping public collections, and soft delete while keeping originals private', async () => {
    const { dbHandle, storage, originalKey, thumbKey, displayKey, now } = await setupFixture();
    try {
      const router = singleStorageRouter(storage);
      // Initially private: nothing in public bucket
      const initRes = await syncPublicObjects(dbHandle.sqlite, router, 'm1');
      expect(initRes.effectivePublic).toBe(false);
      expect(initRes.publicSynced).toBe(false);
      expect((await storage.headObject('public', thumbKey)).exists).toBe(false);
      expect((await storage.headObject('public', displayKey)).exists).toBe(false);
      expect((await storage.headObject('public', originalKey)).exists).toBe(false);

      // Add private media to TWO public collections (col_a and col_b)
      dbHandle.db
        .insert(collectionMedia)
        .values([
          { collectionId: 'col_a', mediaId: 'm1', addedAt: now },
          { collectionId: 'col_b', mediaId: 'm1', addedAt: now },
        ])
        .run();

      const synced = await syncPublicObjects(dbHandle.sqlite, router, 'm1');
      expect(synced.effectivePublic).toBe(true);
      expect(synced.publicSynced).toBe(true);

      const thumbHead = await storage.headObject('public', thumbKey);
      const displayHead = await storage.headObject('public', displayKey);
      expect(thumbHead.exists).toBe(true);
      expect(thumbHead.cacheControl).toBe(PUBLIC_CACHE_CONTROL);
      expect(displayHead.exists).toBe(true);
      expect(displayHead.cacheControl).toBe(PUBLIC_CACHE_CONTROL);
      // Original MUST NEVER enter public bucket
      expect((await storage.headObject('public', originalKey)).exists).toBe(false);

      // Re-running syncPublicObjects repeatedly is idempotent
      const syncedAgain = await syncPublicObjects(dbHandle.sqlite, router, 'm1');
      expect(syncedAgain.publicSynced).toBe(true);

      // Removing from col_a while still in col_b must keep public copies intact
      dbHandle.sqlite
        .prepare('DELETE FROM collection_media WHERE collection_id = ? AND media_id = ?')
        .run('col_a', 'm1');
      const stillPublic = await syncPublicObjects(dbHandle.sqlite, router, 'm1');
      expect(stillPublic.effectivePublic).toBe(true);
      expect((await storage.headObject('public', thumbKey)).exists).toBe(true);

      // Switching col_b to private removes the last public path -> public copies immediately deleted
      dbHandle.db
        .update(collections)
        .set({ visibility: 'private' })
        .where(eq(collections.id, 'col_b'))
        .run();
      const revoked = await syncPublicObjects(dbHandle.sqlite, router, 'm1');
      expect(revoked.effectivePublic).toBe(false);
      expect(revoked.publicSynced).toBe(false);
      expect((await storage.headObject('public', thumbKey)).exists).toBe(false);
      expect((await storage.headObject('public', displayKey)).exists).toBe(false);
      // Private originals and derivatives remain intact in private bucket
      expect((await storage.headObject('private', originalKey)).exists).toBe(true);
      expect((await storage.headObject('private', thumbKey)).exists).toBe(true);

      // Toggle media directly to public, then soft delete -> must immediately revoke public copies
      dbHandle.db.update(media).set({ visibility: 'public' }).where(eq(media.id, 'm1')).run();
      await syncPublicObjects(dbHandle.sqlite, router, 'm1');
      expect(isMediaEffectivelyPublic(dbHandle.sqlite, 'm1')).toBe(true);
      expect((await storage.headObject('public', displayKey)).exists).toBe(true);

      dbHandle.db.update(media).set({ deletedAt: now + 1000 }).where(eq(media.id, 'm1')).run();
      const afterTrash = await syncPublicObjects(dbHandle.sqlite, router, 'm1');
      expect(afterTrash.effectivePublic).toBe(false);
      expect(afterTrash.publicSynced).toBe(false);
      expect((await storage.headObject('public', thumbKey)).exists).toBe(false);
      expect((await storage.headObject('public', displayKey)).exists).toBe(false);
      expect((await storage.headObject('public', originalKey)).exists).toBe(false);
    } finally {
      dbHandle.close();
    }
  });

  it('keeps public_synced = 1 when public deletion fails and recovers via reconcileStalePublicObjects', async () => {
    const { dbHandle, storage, thumbKey, displayKey } = await setupFixture();
    try {
      const router = singleStorageRouter(storage);
      // Make public and sync
      dbHandle.db.update(media).set({ visibility: 'public' }).where(eq(media.id, 'm1')).run();
      await syncPublicObjects(dbHandle.sqlite, router, 'm1');
      expect((await storage.headObject('public', thumbKey)).exists).toBe(true);

      // Switch back to private, then simulate R2 public deletion failure
      dbHandle.db.update(media).set({ visibility: 'private' }).where(eq(media.id, 'm1')).run();

      const failingStorage: StorageAdapter = {
        createPresignedPutUrl: (p) => storage.createPresignedPutUrl(p),
        createPresignedGetUrl: (p) => storage.createPresignedGetUrl(p),
        getObjectStream: (b, k) => storage.getObjectStream(b, k),
        getObjectBuffer: (b, k, m) => storage.getObjectBuffer(b, k, m),
        putObject: (b, k, body, ct, cc) => storage.putObject(b, k, body, ct, cc),
        copyPrivateToPublic: (s, t, o) => storage.copyPrivateToPublic(s, t, o),
        deleteObject: async () => {
          throw new Error('Simulated R2 delete timeout');
        },
        deleteObjects: async () => {
          throw new Error('Simulated R2 delete timeout');
        },
        headObject: (b, k) => storage.headObject(b, k),
        getPublicUrl: (k) => storage.getPublicUrl(k),
      };

      await expect(
        syncPublicObjects(dbHandle.sqlite, singleStorageRouter(failingStorage), 'm1'),
      ).rejects.toThrow(
        'Simulated R2 delete timeout',
      );

      // CRITICAL INVARIANT: public_synced MUST remain 1 because public objects were not deleted
      const dirtyRow = dbHandle.db.select().from(media).where(eq(media.id, 'm1')).get();
      expect(dirtyRow?.publicSynced).toBe(1);
      expect((await storage.headObject('public', thumbKey)).exists).toBe(true);

      // Daily reconciliation sweep detects dirty public_synced = 1 and cleans up once storage recovers
      const reconcileResult = await reconcileStalePublicObjects(dbHandle.sqlite, router);
      expect(reconcileResult).toEqual({
        scanned: 1,
        reconciled: 1,
        failedIds: [],
      });

      const cleanRow = dbHandle.db.select().from(media).where(eq(media.id, 'm1')).get();
      expect(cleanRow?.publicSynced).toBe(0);
      expect((await storage.headObject('public', thumbKey)).exists).toBe(false);
      expect((await storage.headObject('public', displayKey)).exists).toBe(false);
    } finally {
      dbHandle.close();
    }
  });

  it('preserves image/gif display contentType and bounded cache when syncing public GIF media', async () => {
    const { dbHandle, storage, now } = await setupFixture();
    try {
      const gifOrig = 'originals/2026/12/gif1.gif';
      const gifThumb = 'thumbs/2026/12/gif1_640.webp';
      const gifDisplay = 'display/2026/12/gif1.gif';

      await storage.putObject('private', gifOrig, Buffer.from('GIF89a_ORIG'), 'image/gif');
      await storage.putObject('private', gifThumb, Buffer.from('WEBP_FRAME0'), 'image/webp');
      await storage.putObject('private', gifDisplay, Buffer.from('GIF89a_DISP'), 'image/gif');

      dbHandle.db
        .insert(media)
        .values({
          id: 'gif1',
          sha256: 'd'.repeat(64),
          mediaType: 'gif',
          mimeType: 'image/gif',
          sizeBytes: 11,
          width: 480,
          height: 480,
          originalKey: gifOrig,
          displayKey: gifDisplay,
          thumbKey: gifThumb,
          thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
          visibility: 'public',
          publicSynced: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const synced = await syncPublicObjects(dbHandle.sqlite, singleStorageRouter(storage), 'gif1');
      expect(synced.effectivePublic).toBe(true);
      expect(synced.publicSynced).toBe(true);

      const thumbHead = await storage.headObject('public', gifThumb);
      const displayHead = await storage.headObject('public', gifDisplay);
      expect(thumbHead.exists).toBe(true);
      expect(thumbHead.contentType).toBe('image/webp');
      expect(thumbHead.cacheControl).toBe(PUBLIC_CACHE_CONTROL);
      expect(displayHead.exists).toBe(true);
      expect(displayHead.contentType).toBe('image/gif');
      expect(displayHead.cacheControl).toBe(PUBLIC_CACHE_CONTROL);
      expect((await storage.headObject('public', gifOrig)).exists).toBe(false);
    } finally {
      dbHandle.close();
    }
  });
});
