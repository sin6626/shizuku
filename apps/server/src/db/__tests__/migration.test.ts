import { existsSync, mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';

import {
  collectionMedia,
  collections,
  createDatabase,
  media,
  runMigrations,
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
          'idx_collection_media_media',
          'idx_media_tags_tag',
          'idx_collections_public',
          'idx_sessions_expires',
          'idx_uploads_expires',
        ]),
      );

      const mediaColumns = handle.sqlite
        .prepare<[], { readonly name: string }>('PRAGMA table_info(media)')
        .all()
        .map((col) => col.name);
      expect(mediaColumns).toEqual(
        expect.arrayContaining(['media_type', 'duration_ms', 'poster_key', 'ingest_source']),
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
});
