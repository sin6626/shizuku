import { PUBLIC_CACHE_CONTROL, type MediaType, type Visibility } from '@shizuku/shared';

import type { SqliteClient } from '../db/connection.js';
import type { StorageRouter } from './registry.js';
import { inferContentTypeFromKey } from './types.js';

interface MediaSyncRow {
  readonly id: string;
  readonly media_type: MediaType;
  readonly mime_type: string;
  readonly thumb_key: string;
  readonly display_key: string;
  readonly public_synced: number;
  readonly visibility: Visibility;
  readonly storage_profile_id: string | null;
  readonly deleted_at: number | null;
}

export interface SyncPublicObjectsResult {
  readonly mediaId: string;
  readonly exists: boolean;
  readonly effectivePublic: boolean;
  readonly publicSynced: boolean;
}

export interface ReconcileStalePublicResult {
  readonly scanned: number;
  readonly reconciled: number;
  readonly failedIds: readonly string[];
}

function hasPublicCollectionMembership(sqlite: SqliteClient, mediaId: string): boolean {
  const row = sqlite
    .prepare<[string], { readonly found: number }>(
      `SELECT 1 AS found
       FROM collection_media cm
       JOIN collections c ON c.id = cm.collection_id
       WHERE cm.media_id = ? AND c.visibility = 'public'
       LIMIT 1`,
    )
    .get(mediaId);
  return row !== undefined;
}

export function isMediaEffectivelyPublic(sqlite: SqliteClient, mediaId: string): boolean {
  const row = sqlite
    .prepare<[string], { readonly visibility: Visibility; readonly deleted_at: number | null }>(
      'SELECT visibility, deleted_at FROM media WHERE id = ?',
    )
    .get(mediaId);

  if (row === undefined || row.deleted_at !== null) {
    return false;
  }
  return row.visibility === 'public' || hasPublicCollectionMembership(sqlite, mediaId);
}

function resolveDisplayContentType(row: MediaSyncRow): string {
  if (row.media_type === 'gif' || row.display_key.toLowerCase().endsWith('.gif')) {
    return 'image/gif';
  }
  const inferred = inferContentTypeFromKey(row.display_key);
  return inferred !== 'application/octet-stream' ? inferred : row.mime_type;
}

/**
 * Single idempotent synchronizer between private and public buckets for a media item.
 * Originals never enter the public bucket. On revocation, `public_synced` is cleared to 0
 * ONLY after public bucket object deletion succeeds so failures can be retried/reconciled.
 */
export async function syncPublicObjects(
  sqlite: SqliteClient,
  router: StorageRouter,
  mediaId: string,
): Promise<SyncPublicObjectsResult> {
  const row = sqlite
    .prepare<[string], MediaSyncRow>(
      `SELECT id, media_type, mime_type, thumb_key, display_key, public_synced, visibility,
              storage_profile_id, deleted_at
       FROM media
       WHERE id = ?`,
    )
    .get(mediaId);

  if (row === undefined) {
    return {
      mediaId,
      exists: false,
      effectivePublic: false,
      publicSynced: false,
    };
  }

  const storage = router.forProfile(row.storage_profile_id);
  const effectivePublic =
    row.deleted_at === null &&
    (row.visibility === 'public' || hasPublicCollectionMembership(sqlite, row.id));

  if (effectivePublic) {
    const thumbContentType = inferContentTypeFromKey(row.thumb_key);
    const displayContentType = resolveDisplayContentType(row);

    await storage.copyPrivateToPublic(row.thumb_key, row.thumb_key, {
      contentType: thumbContentType === 'application/octet-stream' ? 'image/webp' : thumbContentType,
      cacheControl: PUBLIC_CACHE_CONTROL,
    });
    await storage.copyPrivateToPublic(row.display_key, row.display_key, {
      contentType: displayContentType,
      cacheControl: PUBLIC_CACHE_CONTROL,
    });

    sqlite.prepare('UPDATE media SET public_synced = 1 WHERE id = ?').run(row.id);

    return {
      mediaId: row.id,
      exists: true,
      effectivePublic: true,
      publicSynced: true,
    };
  }

  // Delete public derivatives FIRST; leave public_synced = 1 intact if storage throws.
  await storage.deleteObjects('public', [row.thumb_key, row.display_key]);
  sqlite.prepare('UPDATE media SET public_synced = 0 WHERE id = ?').run(row.id);

  return {
    mediaId: row.id,
    exists: true,
    effectivePublic: false,
    publicSynced: false,
  };
}

/**
 * Compensation sweep for daily cleanup: finds dirty rows where `public_synced = 1`
 * even though the media is no longer effectively public, deletes public copies, and resets flag.
 */
export async function reconcileStalePublicObjects(
  sqlite: SqliteClient,
  router: StorageRouter,
): Promise<ReconcileStalePublicResult> {
  const dirtyRows = sqlite
    .prepare<[], { readonly id: string }>(
      `SELECT m.id
       FROM media m
       WHERE m.public_synced = 1
         AND (
           m.deleted_at IS NOT NULL
           OR (
             m.visibility != 'public'
             AND NOT EXISTS (
               SELECT 1
               FROM collection_media cm
               JOIN collections c ON c.id = cm.collection_id
               WHERE cm.media_id = m.id AND c.visibility = 'public'
             )
           )
         )`,
    )
    .all();

  let reconciled = 0;
  const failedIds: string[] = [];

  for (const row of dirtyRows) {
    try {
      await syncPublicObjects(sqlite, router, row.id);
      reconciled += 1;
    } catch {
      failedIds.push(row.id);
    }
  }

  return {
    scanned: dirtyRows.length,
    reconciled,
    failedIds,
  };
}
