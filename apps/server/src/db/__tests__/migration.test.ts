import { existsSync, mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import {
  collectionMedia,
  collections,
  createDatabase,
  media,
  runMigrations,
  storageProfiles,
  uploads,
} from '../index.js';

const tempDirs: string[] = [];

function removeFileIfExists(filePath: string): void {
  if (existsSync(filePath)) {
    unlinkSync(filePath);
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) {
      continue;
    }
    const dbPath = path.join(dir, 'shizuku.db');
    removeFileIfExists(dbPath);
    removeFileIfExists(`${dbPath}-wal`);
    removeFileIfExists(`${dbPath}-shm`);
    if (existsSync(dir)) {
      rmdirSync(dir);
    }
  }
});

describe('SQLite WAL connection and idempotent migrations', () => {
  it('enables WAL mode, foreign keys, busy_timeout, and cache_size on file-backed SQLite', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shizuku-db-test-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'shizuku.db');

    const handle = createDatabase(dbPath);
    try {
      const journalMode = handle.sqlite.pragma('journal_mode', { simple: true });
      const foreignKeys = handle.sqlite.pragma('foreign_keys', { simple: true });
      const busyTimeout = handle.sqlite.pragma('busy_timeout', { simple: true });
      const synchronous = handle.sqlite.pragma('synchronous', { simple: true });
      const tempStore = handle.sqlite.pragma('temp_store', { simple: true });
      const cacheSize = handle.sqlite.pragma('cache_size', { simple: true });

      expect(String(journalMode).toLowerCase()).toBe('wal');
      expect(foreignKeys).toBe(1);
      expect(busyTimeout).toBe(5000);
      expect(synchronous).toBe(1);
      expect(tempStore).toBe(2);
      expect(cacheSize).toBe(-16000);
    } finally {
      handle.close();
    }
  });

  it('creates all required tables, V2 columns, uploads table, indexes, and FTS5 trigram table idempotently', () => {
    const handle = createDatabase(':memory:');
    try {
      // Re-run migrations multiple times to verify strict idempotency.
      runMigrations(handle.sqlite);
      runMigrations(handle.sqlite);

      const tables = handle.sqlite
        .prepare<[], { readonly name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC",
        )
        .all()
        .map((row) => row.name);

      for (const expectedTable of [
        'api_tokens',
        'collection_media',
        'collections',
        'media',
        'media_fts',
        'media_tags',
        'sessions',
        'site_owner',
        'storage_profiles',
        'tags',
        'uploads',
      ]) {
        expect(tables).toContain(expectedTable);
      }

      const indexes = handle.sqlite
        .prepare<[], { readonly name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'",
        )
        .all()
        .map((row) => row.name);

      expect(indexes).toEqual(
        expect.arrayContaining([
          'idx_media_list',
          'idx_media_storage_profile',
          'idx_collection_media_media',
          'idx_media_tags_tag',
          'idx_collections_public',
          'idx_sessions_expires',
          'idx_uploads_expires',
          'idx_uploads_storage_profile',
          'idx_storage_profiles_active',
          'idx_storage_profiles_name',
        ]),
      );

      const mediaColumns = handle.sqlite
        .prepare<[], { readonly name: string }>('PRAGMA table_info(media)')
        .all()
        .map((col) => col.name);
      expect(mediaColumns).toEqual(
        expect.arrayContaining([
          'media_type',
          'duration_ms',
          'poster_key',
          'ingest_source',
          'storage_profile_id',
        ]),
      );

      const uploadColumns = handle.sqlite
        .prepare<[], { readonly name: string }>('PRAGMA table_info(uploads)')
        .all()
        .map((col) => col.name);
      expect(uploadColumns).toEqual([
        'id',
        'sha256',
        'size_bytes',
        'mime_type',
        'meta_json',
        'created_at',
        'expires_at',
        'storage_profile_id',
      ]);

      const ftsSql = handle.sqlite
        .prepare<[], { readonly sql: string }>(
          "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'media_fts'",
        )
        .get();
      expect(ftsSql?.sql.toLowerCase()).toContain('fts5');
      expect(ftsSql?.sql.toLowerCase()).toContain('trigram');
    } finally {
      handle.close();
    }
  });

  it('keeps site_owner to a single row with the owner columns', () => {
    const handle = createDatabase(':memory:');
    try {
      const columns = handle.sqlite
        .prepare<[], { readonly name: string }>('PRAGMA table_info(site_owner)')
        .all()
        .map((col) => col.name);
      expect(columns).toEqual([
        'id',
        'login_name',
        'custom_name',
        'avatar_key',
        'avatar_provider',
        'updated_at',
      ]);

      handle.sqlite.prepare("INSERT INTO site_owner (id, login_name) VALUES (1, 'Sin')").run();
      expect(() =>
        handle.sqlite.prepare("INSERT INTO site_owner (id, login_name) VALUES (2, 'Other')").run(),
      ).toThrow(/CHECK constraint failed/);
      runMigrations(handle.sqlite);
      expect(
        handle.sqlite.prepare<[], { readonly login_name: string }>('SELECT login_name FROM site_owner').all(),
      ).toEqual([{ login_name: 'Sin' }]);
    } finally {
      handle.close();
    }
  });

  it('supports Drizzle CRUD on uploads/media/collections and enforces foreign key cascades', () => {
    const handle = createDatabase(':memory:');
    try {
      const now = 1_764_691_200_000;

      handle.db
        .insert(uploads)
        .values({
          id: 'up_01',
          sha256: 'a'.repeat(64),
          sizeBytes: 12_345,
          mimeType: 'image/png',
          metaJson: JSON.stringify({ title: 'Draft' }),
          createdAt: now,
          expiresAt: now + 900_000,
        })
        .run();

      const savedUpload = handle.db.select().from(uploads).where(eq(uploads.id, 'up_01')).get();
      expect(savedUpload?.sizeBytes).toBe(12_345);
      expect(savedUpload?.mimeType).toBe('image/png');

      handle.db
        .insert(media)
        .values({
          id: 'm_01',
          sha256: 'b'.repeat(64),
          mediaType: 'image',
          mimeType: 'image/webp',
          sizeBytes: 98_765,
          width: 1200,
          height: 800,
          originalKey: 'originals/2026/12/m_01.png',
          displayKey: 'display/2026/12/m_01_1920.webp',
          thumbKey: 'thumbs/2026/12/m_01_640.webp',
          thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      handle.db
        .insert(collections)
        .values({
          id: 'col_01',
          slug: 'gallery-picks',
          name: 'Gallery Picks',
          coverMediaId: 'm_01',
          visibility: 'public',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      handle.db
        .insert(collectionMedia)
        .values({
          collectionId: 'col_01',
          mediaId: 'm_01',
          addedAt: now,
        })
        .run();

      // Re-running migrations with existing data preserves rows cleanly.
      runMigrations(handle.sqlite);

      // Deleting media cascades collection_media and sets collections.cover_media_id to NULL.
      handle.db.delete(media).where(eq(media.id, 'm_01')).run();

      const remainingLinks = handle.db.select().from(collectionMedia).all();
      const updatedCollection = handle.db
        .select()
        .from(collections)
        .where(eq(collections.id, 'col_01'))
        .get();

      expect(remainingLinks).toHaveLength(0);
      expect(updatedCollection?.coverMediaId).toBeNull();
    } finally {
      handle.close();
    }
  });

  it('upgrades a legacy database without storage_profiles cleanly while preserving every existing media/upload row and defaulting storage_profile_id to NULL', () => {
    const legacy = new Database(':memory:');
    try {
      legacy.pragma('foreign_keys = ON');
      legacy.exec(`
        CREATE TABLE media (
          id              TEXT PRIMARY KEY,
          sha256          TEXT UNIQUE NOT NULL,
          media_type      TEXT NOT NULL,
          mime_type       TEXT NOT NULL,
          size_bytes      INTEGER NOT NULL,
          width           INTEGER NOT NULL,
          height          INTEGER NOT NULL,
          duration_ms     INTEGER,
          original_key    TEXT NOT NULL,
          display_key     TEXT NOT NULL,
          thumb_key       TEXT NOT NULL,
          poster_key      TEXT,
          public_synced   INTEGER NOT NULL DEFAULT 0,
          thumbhash       TEXT NOT NULL,
          dominant_color  TEXT,
          title           TEXT,
          note            TEXT,
          source_url      TEXT,
          source_app      TEXT,
          ingest_source   TEXT NOT NULL DEFAULT 'upload',
          ocr_text        TEXT NOT NULL DEFAULT '',
          ocr_status      TEXT NOT NULL DEFAULT 'pending',
          agent_summary   TEXT NOT NULL DEFAULT '',
          ext_metadata    TEXT NOT NULL DEFAULT '{}',
          visibility      TEXT NOT NULL DEFAULT 'private',
          created_at      INTEGER NOT NULL,
          updated_at      INTEGER NOT NULL,
          deleted_at      INTEGER
        );
        CREATE TABLE uploads (
          id              TEXT PRIMARY KEY,
          sha256          TEXT NOT NULL,
          size_bytes      INTEGER NOT NULL,
          mime_type       TEXT NOT NULL,
          meta_json       TEXT NOT NULL DEFAULT '{}',
          created_at      INTEGER NOT NULL,
          expires_at      INTEGER NOT NULL
        );
      `);

      const now = 1_764_691_200_000;
      legacy
        .prepare(
          `INSERT INTO media (
            id, sha256, media_type, mime_type, size_bytes, width, height, duration_ms,
            original_key, display_key, thumb_key, poster_key, public_synced, thumbhash,
            dominant_color, title, note, source_url, source_app, ingest_source, ocr_text,
            ocr_status, agent_summary, ext_metadata, visibility, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'upload', ?, ?, ?, '{}', ?, ?, ?, NULL)`,
        )
        .run(
          'm_legacy_1',
          '1'.repeat(64),
          'image',
          'image/png',
          12_000,
          800,
          600,
          'originals/2026/12/m_legacy_1.png',
          'display/2026/12/m_legacy_1_1920.webp',
          'thumbs/2026/12/m_legacy_1_640.webp',
          1,
          'thumbhash_1',
          '#112233',
          'Legacy One',
          'Legacy note',
          'https://example.com/1',
          'web',
          'legacy ocr',
          'done',
          'summary',
          'public',
          now,
          now,
        );
      legacy
        .prepare(
          `INSERT INTO media (
            id, sha256, media_type, mime_type, size_bytes, width, height, duration_ms,
            original_key, display_key, thumb_key, poster_key, public_synced, thumbhash,
            dominant_color, title, note, source_url, source_app, ingest_source, ocr_text,
            ocr_status, agent_summary, ext_metadata, visibility, created_at, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'upload', ?, ?, ?, '{}', ?, ?, ?, NULL)`,
        )
        .run(
          'm_legacy_2',
          '2'.repeat(64),
          'gif',
          'image/gif',
          34_000,
          400,
          300,
          'originals/2026/12/m_legacy_2.gif',
          'display/2026/12/m_legacy_2.gif',
          'thumbs/2026/12/m_legacy_2_640.webp',
          0,
          'thumbhash_2',
          null,
          null,
          null,
          null,
          null,
          '',
          'pending',
          '',
          'private',
          now + 1,
          now + 1,
        );
      legacy
        .prepare(
          `INSERT INTO uploads (id, sha256, size_bytes, mime_type, meta_json, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('up_legacy_1', '3'.repeat(64), 4096, 'image/webp', '{"title":"Pending"}', now, now + 900_000);

      const mediaBefore = legacy.prepare('SELECT * FROM media ORDER BY id ASC').all() as Array<
        Record<string, unknown>
      >;
      const uploadsBefore = legacy.prepare('SELECT * FROM uploads ORDER BY id ASC').all() as Array<
        Record<string, unknown>
      >;

      // Run twice to verify upgrade + subsequent startup idempotency.
      runMigrations(legacy);
      runMigrations(legacy);

      const mediaAfter = legacy.prepare('SELECT * FROM media ORDER BY id ASC').all() as Array<
        Record<string, unknown>
      >;
      const uploadsAfter = legacy.prepare('SELECT * FROM uploads ORDER BY id ASC').all() as Array<
        Record<string, unknown>
      >;

      expect(mediaAfter).toHaveLength(mediaBefore.length);
      for (let i = 0; i < mediaBefore.length; i += 1) {
        expect(mediaAfter[i]).toEqual({
          ...mediaBefore[i],
          storage_profile_id: null,
        });
      }

      expect(uploadsAfter).toHaveLength(uploadsBefore.length);
      for (let i = 0; i < uploadsBefore.length; i += 1) {
        expect(uploadsAfter[i]).toEqual({
          ...uploadsBefore[i],
          storage_profile_id: null,
        });
      }
    } finally {
      legacy.close();
    }
  });

  it('enforces storage_profiles foreign keys, unique active partial index, and distinct buckets', () => {
    const handle = createDatabase(':memory:');
    try {
      const now = 1_764_691_200_000;

      handle.db
        .insert(storageProfiles)
        .values({
          id: 'sp_01',
          name: 'Primary Custom',
          provider: 'r2',
          endpoint: 'https://acc1.r2.cloudflarestorage.com',
          region: 'auto',
          forcePathStyle: 1,
          accessKeyId: 'AKIA1111111111',
          secretCiphertext: 'v1.iv.tag.ct1',
          privateBucket: 'priv-1',
          publicBucket: 'pub-1',
          publicBaseUrl: 'https://pub1.example.com',
          isActive: 1,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      // Inserting a second active profile MUST fail via idx_storage_profiles_active.
      expect(() => {
        handle.db
          .insert(storageProfiles)
          .values({
            id: 'sp_02',
            name: 'Second Active',
            provider: 's3',
            endpoint: 'https://s3.example.com',
            region: 'us-east-1',
            forcePathStyle: 0,
            accessKeyId: 'AKIA2222222222',
            secretCiphertext: 'v1.iv.tag.ct2',
            privateBucket: 'priv-2',
            publicBucket: 'pub-2',
            publicBaseUrl: 'https://pub2.example.com',
            isActive: 1,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }).toThrow(/UNIQUE constraint failed/i);

      // Multiple inactive profiles are allowed.
      handle.db
        .insert(storageProfiles)
        .values({
          id: 'sp_02',
          name: 'Backup Inactive',
          provider: 's3',
          endpoint: 'https://s3.example.com',
          region: 'us-east-1',
          forcePathStyle: 0,
          accessKeyId: 'AKIA2222222222',
          secretCiphertext: 'v1.iv.tag.ct2',
          privateBucket: 'priv-2',
          publicBucket: 'pub-2',
          publicBaseUrl: 'https://pub2.example.com',
          isActive: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      // Same private & public bucket MUST fail via CHECK constraint.
      expect(() => {
        handle.db
          .insert(storageProfiles)
          .values({
            id: 'sp_03',
            name: 'Same Bucket',
            provider: 's3',
            endpoint: 'https://s3.example.com',
            region: 'us-east-1',
            forcePathStyle: 1,
            accessKeyId: 'AKIA3333333333',
            secretCiphertext: 'v1.iv.tag.ct3',
            privateBucket: 'dup-bucket',
            publicBucket: 'dup-bucket',
            publicBaseUrl: 'https://pub3.example.com',
            isActive: 0,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }).toThrow(/CHECK constraint failed/i);

      // Attach a media row and an upload row to sp_01 -> deleting sp_01 MUST fail via FK.
      handle.db
        .insert(media)
        .values({
          id: 'm_sp_01',
          sha256: 'c'.repeat(64),
          mediaType: 'image',
          mimeType: 'image/png',
          sizeBytes: 1024,
          width: 100,
          height: 100,
          originalKey: 'originals/2026/12/m_sp_01.png',
          displayKey: 'display/2026/12/m_sp_01_1920.webp',
          thumbKey: 'thumbs/2026/12/m_sp_01_640.webp',
          thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
          storageProfileId: 'sp_01',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      expect(() => {
        handle.sqlite.prepare('DELETE FROM storage_profiles WHERE id = ?').run('sp_01');
      }).toThrow(/FOREIGN KEY constraint failed/i);

      // Even after media is removed, a referencing upload row also blocks deletion.
      handle.db
        .insert(uploads)
        .values({
          id: 'up_sp_01',
          sha256: 'd'.repeat(64),
          sizeBytes: 1024,
          mimeType: 'image/png',
          metaJson: '{}',
          storageProfileId: 'sp_01',
          createdAt: now,
          expiresAt: now + 900_000,
        })
        .run();
      handle.db.delete(media).where(eq(media.id, 'm_sp_01')).run();

      expect(() => {
        handle.sqlite.prepare('DELETE FROM storage_profiles WHERE id = ?').run('sp_01');
      }).toThrow(/FOREIGN KEY constraint failed/i);

      // Once both references are gone, deletion succeeds.
      handle.db.delete(uploads).where(eq(uploads.id, 'up_sp_01')).run();
      const deleted = handle.sqlite
        .prepare('DELETE FROM storage_profiles WHERE id = ?')
        .run('sp_01');
      expect(deleted.changes).toBe(1);
    } finally {
      handle.close();
    }
  });
});
