import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDatabase, media, rebuildMediaFts, sessions, uploads } from '../../db/index.js';
import { LocalS3MockAdapter, singleStorageRouter } from '../../storage/index.js';
import { runDailyMaintenance, startDailyMaintenanceScheduler } from '../index.js';

const tempDirs: string[] = [];
const MS_PER_DAY = 86_400_000;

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

describe('Daily maintenance and reconciliation job', () => {
  it('purges >30d trash (storage+DB+FTS), purges expired uploads/staging, purges expired sessions, and reconciles dirty public_synced=1 rows', async () => {
    const rootDir = mkdtempSync(path.join(os.tmpdir(), 'shizuku-maint-'));
    tempDirs.push(rootDir);

    const baseNow = 1_764_691_200_000;
    const dbHandle = createDatabase(':memory:');
    const storage = new LocalS3MockAdapter({
      rootDir,
      baseUrl: 'http://127.0.0.1:4190',
      signingSecret: 'maint-secret',
    });

    try {
      const seedMedia = async (params: {
        id: string;
        visibility: 'private' | 'public';
        publicSynced: number;
        deletedAt: number | null;
        putPublicCopy?: boolean;
      }) => {
        const origKey = `originals/2026/12/${params.id}.png`;
        const thumbKey = `thumbs/2026/12/${params.id}_640.webp`;
        const displayKey = `display/2026/12/${params.id}_1920.webp`;
        await storage.putObject('private', origKey, Buffer.from('ORIG'), 'image/png');
        await storage.putObject('private', thumbKey, Buffer.from('THUMB'), 'image/webp');
        await storage.putObject('private', displayKey, Buffer.from('DISP'), 'image/webp');
        if (params.putPublicCopy) {
          await storage.copyPrivateToPublic(thumbKey, thumbKey, { contentType: 'image/webp' });
          await storage.copyPrivateToPublic(displayKey, displayKey, { contentType: 'image/webp' });
        }

        dbHandle.db
          .insert(media)
          .values({
            id: params.id,
            sha256: createHash('sha256').update(params.id).digest('hex'),
            mediaType: 'image',
            mimeType: 'image/png',
            sizeBytes: 512,
            width: 800,
            height: 600,
            originalKey: origKey,
            displayKey,
            thumbKey,
            thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
            title: `title_${params.id}`,
            visibility: params.visibility,
            publicSynced: params.publicSynced,
            createdAt: baseNow,
            updatedAt: baseNow,
            deletedAt: params.deletedAt,
          })
          .run();
        rebuildMediaFts(dbHandle.sqlite, params.id);
      };

      // 1. Old trashed media (deleted 31 days ago) -> MUST be permanently purged
      await seedMedia({
        id: 'm_old_trash',
        visibility: 'private',
        publicSynced: 0,
        deletedAt: baseNow - 31 * MS_PER_DAY,
        putPublicCopy: true,
      });

      // 2. Recent trashed media (deleted 5 days ago) -> MUST be retained
      await seedMedia({
        id: 'm_recent_trash',
        visibility: 'private',
        publicSynced: 0,
        deletedAt: baseNow - 5 * MS_PER_DAY,
      });

      // 3. Dirty private media with public_synced = 1 and lingering public copies -> MUST be reconciled to 0
      await seedMedia({
        id: 'm_dirty_public',
        visibility: 'private',
        publicSynced: 1,
        deletedAt: null,
        putPublicCopy: true,
      });

      // 4. Legitimate active public media -> MUST stay synced and untouched
      await seedMedia({
        id: 'm_valid_public',
        visibility: 'public',
        publicSynced: 1,
        deletedAt: null,
        putPublicCopy: true,
      });

      // 5. Expired upload session + orphan staging object vs active upload session
      await storage.putObject('private', 'staging/up_expired', Buffer.from('ORPHAN'), 'image/png');
      await storage.putObject('private', 'staging/up_active', Buffer.from('ACTIVE'), 'image/png');
      dbHandle.db
        .insert(uploads)
        .values([
          {
            id: 'up_expired',
            sha256: '1'.repeat(64),
            sizeBytes: 6,
            mimeType: 'image/png',
            createdAt: baseNow - 3_600_000,
            expiresAt: baseNow - 1_000,
          },
          {
            id: 'up_active',
            sha256: '2'.repeat(64),
            sizeBytes: 6,
            mimeType: 'image/png',
            createdAt: baseNow,
            expiresAt: baseNow + 900_000,
          },
        ])
        .run();

      // 6. Expired session vs active session
      dbHandle.db
        .insert(sessions)
        .values([
          { id: 's_exp', tokenHash: 'a'.repeat(64), createdAt: baseNow - 10_000, expiresAt: baseNow - 1 },
          { id: 's_ok', tokenHash: 'b'.repeat(64), createdAt: baseNow, expiresAt: baseNow + 10_000 },
        ])
        .run();

      const report = await runDailyMaintenance({
        sqlite: dbHandle.sqlite,
        storage: singleStorageRouter(storage),
        now: () => baseNow,
      });

      expect(report).toEqual({
        purgedTrashCount: 1,
        purgedUploadsCount: 1,
        purgedSessionsCount: 1,
        reconciledPublicCount: 1,
        failedTrashMediaIds: [],
        failedUploadIds: [],
        failedReconcileIds: [],
      });

      // Verify old trash purged from storage, DB, and FTS5
      expect((await storage.headObject('private', 'originals/2026/12/m_old_trash.png')).exists).toBe(
        false,
      );
      expect((await storage.headObject('public', 'thumbs/2026/12/m_old_trash_640.webp')).exists).toBe(
        false,
      );
      expect(dbHandle.db.select().from(media).where(eq(media.id, 'm_old_trash')).get()).toBeUndefined();
      const ftsOld = dbHandle.sqlite
        .prepare<[string], { readonly cnt: number }>(
          'SELECT COUNT(*) AS cnt FROM media_fts WHERE media_id = ?',
        )
        .get('m_old_trash');
      expect(ftsOld?.cnt).toBe(0);

      // Recent trash preserved
      expect(dbHandle.db.select().from(media).where(eq(media.id, 'm_recent_trash')).get()).toBeDefined();

      // Dirty public_synced reconciled to 0 & public copies deleted
      const dirtyAfter = dbHandle.db.select().from(media).where(eq(media.id, 'm_dirty_public')).get();
      expect(dirtyAfter?.publicSynced).toBe(0);
      expect(
        (await storage.headObject('public', 'thumbs/2026/12/m_dirty_public_640.webp')).exists,
      ).toBe(false);

      // Valid public untouched
      expect(
        (await storage.headObject('public', 'thumbs/2026/12/m_valid_public_640.webp')).exists,
      ).toBe(true);

      // Expired upload & staging deleted; active upload & staging intact
      expect((await storage.headObject('private', 'staging/up_expired')).exists).toBe(false);
      expect(dbHandle.db.select().from(uploads).where(eq(uploads.id, 'up_expired')).get()).toBeUndefined();
      expect((await storage.headObject('private', 'staging/up_active')).exists).toBe(true);
      expect(dbHandle.db.select().from(uploads).where(eq(uploads.id, 'up_active')).get()).toBeDefined();

      // Scheduler starts & stops cleanly without leaking active handles or spurious error logs on clean run
      const cleanLogger = { error: vi.fn() };
      const scheduler = startDailyMaintenanceScheduler({
        sqlite: dbHandle.sqlite,
        storage: singleStorageRouter(storage),
        initialDelayMs: 60_000,
        intervalMs: MS_PER_DAY,
        logger: cleanLogger,
        now: () => baseNow,
      });
      const manualRun = await scheduler.runNow();
      expect(manualRun.purgedTrashCount).toBe(0);
      expect(cleanLogger.error).not.toHaveBeenCalled();
      scheduler.stop();
    } finally {
      dbHandle.close();
    }
  });

  it('logs explicit error messages from scheduler when maintenance report contains non-empty failed*Ids', async () => {
    const rootDir = mkdtempSync(path.join(os.tmpdir(), 'shizuku-maint-fail-'));
    tempDirs.push(rootDir);

    const baseNow = 1_764_691_200_000;
    const dbHandle = createDatabase(':memory:');
    const baseStorage = new LocalS3MockAdapter({
      rootDir,
      baseUrl: 'http://127.0.0.1:4190',
      signingSecret: 'maint-fail-secret',
    });

    // Storage proxy that simulates transient R2 deletion failures for all three maintenance phases
    const failingStorage = Object.assign(Object.create(Object.getPrototypeOf(baseStorage)), baseStorage, {
      async deleteObject(_bucket: 'private' | 'public', key: string): Promise<void> {
        throw new Error(`Simulated R2 deleteObject failure for ${key}`);
      },
      async deleteObjects(_bucket: 'private' | 'public', keys: readonly string[]): Promise<void> {
        throw new Error(`Simulated R2 deleteObjects failure for ${keys.join(',')}`);
      },
    }) as LocalS3MockAdapter;

    try {
      const insertMedia = (id: string, deletedAt: number | null, publicSynced: number) => {
        dbHandle.db
          .insert(media)
          .values({
            id,
            sha256: createHash('sha256').update(id).digest('hex'),
            mediaType: 'image',
            mimeType: 'image/png',
            sizeBytes: 256,
            width: 640,
            height: 480,
            originalKey: `originals/2026/12/${id}.png`,
            displayKey: `display/2026/12/${id}_1920.webp`,
            thumbKey: `thumbs/2026/12/${id}_640.webp`,
            thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
            title: id,
            visibility: 'private',
            publicSynced,
            createdAt: baseNow,
            updatedAt: baseNow,
            deletedAt,
          })
          .run();
      };

      // 1. Expired trash item whose R2 deletion fails -> failedTrashMediaIds
      insertMedia('m_fail_trash', baseNow - 35 * MS_PER_DAY, 0);
      // 2. Dirty private item with public_synced=1 whose public deletion fails -> failedReconcileIds
      insertMedia('m_fail_reconcile', null, 1);
      // 3. Expired upload session whose staging deletion fails -> failedUploadIds
      dbHandle.db
        .insert(uploads)
        .values({
          id: 'up_fail_staging',
          sha256: 'f'.repeat(64),
          sizeBytes: 128,
          mimeType: 'image/png',
          createdAt: baseNow - 3_600_000,
          expiresAt: baseNow - 1_000,
        })
        .run();

      const loggedErrors: string[] = [];
      const scheduler = startDailyMaintenanceScheduler({
        sqlite: dbHandle.sqlite,
        storage: singleStorageRouter(failingStorage),
        initialDelayMs: 60_000,
        intervalMs: MS_PER_DAY,
        now: () => baseNow,
        logger: {
          error: (...args: unknown[]) => {
            loggedErrors.push(args.map((a) => String(a)).join(' '));
          },
        },
      });

      const report = await scheduler.runNow();
      scheduler.stop();

      expect(report.failedTrashMediaIds).toEqual(['m_fail_trash']);
      expect(report.failedUploadIds).toEqual(['up_fail_staging']);
      expect(report.failedReconcileIds).toEqual(['m_fail_reconcile']);

      expect(loggedErrors).toHaveLength(1);
      expect(loggedErrors[0]).toContain('Daily maintenance completed with partial failures');
      expect(loggedErrors[0]).toContain('failedTrashMediaIds(1)=[m_fail_trash]');
      expect(loggedErrors[0]).toContain('failedUploadIds(1)=[up_fail_staging]');
      expect(loggedErrors[0]).toContain('failedReconcileIds(1)=[m_fail_reconcile]');
    } finally {
      dbHandle.close();
    }
  });
});
