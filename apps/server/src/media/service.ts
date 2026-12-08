import {
  MediaCountsResponseSchema,
  type AdminMediaDTO,
  type AdminMediaDetailResponse,
  type ApiErrorCode,
  type MediaBatchRequest,
  type MediaBatchResponse,
  type MediaCountsResponse,
  type MediaListQuery,
  type MediaListResponse,
  type MediaOcrUpdateInput,
  type MediaUpdateInput,
} from '@shizuku/shared';

import { listAdminCollectionsForMedia } from '../collections/service.js';
import type { SqliteClient } from '../db/connection.js';
import { rebuildMediaFts } from '../db/fts.js';
import { searchAdminMedia, type MediaRecordRow } from '../db/search.js';
import { syncPublicObjects } from '../storage/sync.js';
import type { StorageRouter } from '../storage/registry.js';
import {
  InvalidCollectionIdsError,
  assertCollectionsExist,
  attachTagsAndCollectionsInTx,
} from './dedupe.js';
import { buildAdminMediaDTO, getMediaRowById } from './dto.js';

export class MediaHttpError extends Error {
  readonly status: 400 | 404;
  readonly code: ApiErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    status: 400 | 404,
    code: ApiErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'MediaHttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface MediaStorageKeysRow {
  readonly id: string;
  readonly original_key: string;
  readonly display_key: string;
  readonly thumb_key: string;
  readonly poster_key: string | null;
  readonly storage_profile_id: string | null;
}

/**
 * Permanently removes a media item's public & private storage objects FIRST,
 * then deletes its SQLite row and FTS5 entry so storage errors never leave orphan objects.
 */
export async function permanentlyDeleteMediaRecord(
  sqlite: SqliteClient,
  router: StorageRouter,
  row: MediaStorageKeysRow,
): Promise<void> {
  const storage = router.forProfile(row.storage_profile_id);
  await storage.deleteObjects('public', [row.thumb_key, row.display_key]);

  const privateKeys = [row.original_key, row.thumb_key, row.display_key];
  if (row.poster_key !== null) {
    privateKeys.push(row.poster_key);
  }
  await storage.deleteObjects('private', privateKeys);

  sqlite.transaction(() => {
    sqlite.prepare('DELETE FROM media WHERE id = ?').run(row.id);
    rebuildMediaFts(sqlite, row.id);
  })();
}

export async function listAdminMedia(
  sqlite: SqliteClient,
  storage: StorageRouter,
  query: MediaListQuery,
): Promise<MediaListResponse> {
  const page = searchAdminMedia(sqlite, {
    q: query.q,
    collection: query.collection,
    tag: query.tag,
    mediaType: query.mediaType,
    visibility: query.visibility,
    sourceApp: query.sourceApp,
    from: query.from,
    to: query.to,
    unorganized: query.unorganized,
    trash: query.trash,
    cursor: query.cursor,
    limit: query.limit,
  });

  const items = await Promise.all(
    page.rows.map((row) => buildAdminMediaDTO(sqlite, storage, row, { includeOriginalUrl: false })),
  );

  return {
    items,
    nextCursor: page.nextCursor,
    total: page.total ?? items.length,
  };
}

export function getAdminMediaCounts(sqlite: SqliteClient): MediaCountsResponse {
  const row = sqlite
    .prepare<
      [],
      {
        readonly all_count: number;
        readonly unorganized_count: number;
        readonly trash_count: number;
      }
    >(
      `SELECT
        COUNT(CASE WHEN m.deleted_at IS NULL THEN 1 END) AS all_count,
        COUNT(
          CASE
            WHEN m.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM collection_media cm WHERE cm.media_id = m.id)
            THEN 1
          END
        ) AS unorganized_count,
        COUNT(CASE WHEN m.deleted_at IS NOT NULL THEN 1 END) AS trash_count
       FROM media m`,
    )
    .get();

  return MediaCountsResponseSchema.parse({
    all: row?.all_count ?? 0,
    unorganized: row?.unorganized_count ?? 0,
    trash: row?.trash_count ?? 0,
  });
}

export async function getAdminMediaDetail(
  sqlite: SqliteClient,
  storage: StorageRouter,
  mediaId: string,
): Promise<AdminMediaDetailResponse> {
  const row = getMediaRowById(sqlite, mediaId);
  if (row === null) {
    throw new MediaHttpError(404, 'NOT_FOUND', 'Media item not found');
  }

  const [mediaDto, collections] = await Promise.all([
    buildAdminMediaDTO(sqlite, storage, row, { includeOriginalUrl: true }),
    listAdminCollectionsForMedia(sqlite, storage, mediaId),
  ]);

  return { media: mediaDto, collections };
}

export async function updateAdminMedia(
  sqlite: SqliteClient,
  storage: StorageRouter,
  mediaId: string,
  input: MediaUpdateInput,
  nowMs: number,
): Promise<AdminMediaDetailResponse> {
  const existing = getMediaRowById(sqlite, mediaId);
  if (existing === null) {
    throw new MediaHttpError(404, 'NOT_FOUND', 'Media item not found');
  }

  try {
    sqlite.transaction(() => {
      if (input.collectionIds !== undefined) {
        assertCollectionsExist(sqlite, input.collectionIds);
      }

      const nextTitle = input.title !== undefined ? input.title : existing.title;
      const nextNote = input.note !== undefined ? input.note : existing.note;
      const nextSourceUrl = input.sourceUrl !== undefined ? input.sourceUrl : existing.source_url;
      const nextOcrText = input.ocrText !== undefined ? input.ocrText : existing.ocr_text;
      const nextOcrStatus = input.ocrStatus !== undefined ? input.ocrStatus : existing.ocr_status;
      const nextAgentSummary =
        input.agentSummary !== undefined ? input.agentSummary : existing.agent_summary;
      const nextExtMetadata =
        input.extMetadata !== undefined ? JSON.stringify(input.extMetadata) : existing.ext_metadata;
      const nextVisibility =
        input.visibility !== undefined ? input.visibility : existing.visibility;

      sqlite
        .prepare(
          `UPDATE media
           SET title = ?,
               note = ?,
               source_url = ?,
               ocr_text = ?,
               ocr_status = ?,
               agent_summary = ?,
               ext_metadata = ?,
               visibility = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          nextTitle,
          nextNote,
          nextSourceUrl,
          nextOcrText,
          nextOcrStatus,
          nextAgentSummary,
          nextExtMetadata,
          nextVisibility,
          nowMs,
          mediaId,
        );

      if (input.tags !== undefined) {
        sqlite.prepare('DELETE FROM media_tags WHERE media_id = ?').run(mediaId);
        attachTagsAndCollectionsInTx(sqlite, mediaId, { tags: input.tags, nowMs });
      }

      if (input.collectionIds !== undefined) {
        sqlite.prepare('DELETE FROM collection_media WHERE media_id = ?').run(mediaId);
        attachTagsAndCollectionsInTx(sqlite, mediaId, {
          collectionIds: input.collectionIds,
          nowMs,
        });
      }

      rebuildMediaFts(sqlite, mediaId);
    })();
  } catch (err) {
    if (err instanceof InvalidCollectionIdsError) {
      throw new MediaHttpError(400, 'VALIDATION_ERROR', err.message, {
        missingCollectionIds: err.missingIds,
      });
    }
    throw err;
  }

  await syncPublicObjects(sqlite, storage, mediaId);
  return getAdminMediaDetail(sqlite, storage, mediaId);
}

export async function updateAdminMediaOcr(
  sqlite: SqliteClient,
  storage: StorageRouter,
  mediaId: string,
  input: MediaOcrUpdateInput,
  nowMs: number,
): Promise<AdminMediaDTO> {
  const existing = getMediaRowById(sqlite, mediaId);
  if (existing === null) {
    throw new MediaHttpError(404, 'NOT_FOUND', 'Media item not found');
  }

  sqlite.transaction(() => {
    sqlite
      .prepare('UPDATE media SET ocr_text = ?, ocr_status = ?, updated_at = ? WHERE id = ?')
      .run(input.ocrText, input.ocrStatus, nowMs, mediaId);
    rebuildMediaFts(sqlite, mediaId);
  })();

  const updated = getMediaRowById(sqlite, mediaId);
  if (updated === null) {
    throw new Error(`Media item ${mediaId} disappeared after OCR update`);
  }
  return buildAdminMediaDTO(sqlite, storage, updated, { includeOriginalUrl: false });
}

export async function deleteAdminMedia(
  sqlite: SqliteClient,
  storage: StorageRouter,
  mediaId: string,
  options: { readonly permanent: boolean; readonly nowMs: number },
): Promise<
  | { readonly id: string; readonly deleted: true; readonly permanent: true }
  | {
      readonly id: string;
      readonly deleted: true;
      readonly permanent: false;
      readonly deletedAt: number;
    }
> {
  const existing = getMediaRowById(sqlite, mediaId);
  if (existing === null) {
    throw new MediaHttpError(404, 'NOT_FOUND', 'Media item not found');
  }

  if (options.permanent) {
    await permanentlyDeleteMediaRecord(sqlite, storage, existing);
    return { id: mediaId, deleted: true, permanent: true };
  }

  const deletedAt = existing.deleted_at ?? options.nowMs;
  sqlite
    .prepare('UPDATE media SET deleted_at = ?, updated_at = ? WHERE id = ?')
    .run(deletedAt, options.nowMs, mediaId);

  await syncPublicObjects(sqlite, storage, mediaId);
  return { id: mediaId, deleted: true, permanent: false, deletedAt };
}

export async function restoreAdminMedia(
  sqlite: SqliteClient,
  storage: StorageRouter,
  mediaId: string,
  nowMs: number,
): Promise<AdminMediaDTO> {
  const existing = getMediaRowById(sqlite, mediaId);
  if (existing === null) {
    throw new MediaHttpError(404, 'NOT_FOUND', 'Media item not found');
  }

  sqlite.transaction(() => {
    sqlite
      .prepare('UPDATE media SET deleted_at = NULL, updated_at = ? WHERE id = ?')
      .run(nowMs, mediaId);
    rebuildMediaFts(sqlite, mediaId);
  })();

  await syncPublicObjects(sqlite, storage, mediaId);

  const restored = getMediaRowById(sqlite, mediaId);
  if (restored === null) {
    throw new Error(`Media item ${mediaId} disappeared after restore`);
  }
  return buildAdminMediaDTO(sqlite, storage, restored, { includeOriginalUrl: false });
}

function selectExistingMediaRows(sqlite: SqliteClient, ids: readonly string[]): MediaRecordRow[] {
  const uniqueIds = Array.from(new Set(ids));
  if (uniqueIds.length === 0) {
    return [];
  }
  const placeholders = uniqueIds.map(() => '?').join(', ');
  return sqlite
    .prepare<string[], MediaRecordRow>(
      `SELECT
        id, sha256, media_type, mime_type, size_bytes, width, height, duration_ms,
        original_key, display_key, thumb_key, poster_key, public_synced, thumbhash,
        dominant_color, title, note, source_url, source_app, ingest_source, ocr_text,
        ocr_status, agent_summary, ext_metadata, visibility, storage_profile_id,
        created_at, updated_at, deleted_at
       FROM media
       WHERE id IN (${placeholders})`,
    )
    .all(...uniqueIds);
}

export async function executeAdminMediaBatch(
  sqlite: SqliteClient,
  storage: StorageRouter,
  request: MediaBatchRequest,
  nowMs: number,
): Promise<MediaBatchResponse> {
  const rows = selectExistingMediaRows(sqlite, request.ids);
  if (rows.length === 0) {
    return { affectedCount: 0 };
  }

  if (request.action === 'purge') {
    for (const row of rows) {
      await permanentlyDeleteMediaRecord(sqlite, storage, row);
    }
    return { affectedCount: rows.length };
  }

  try {
    sqlite.transaction(() => {
      switch (request.action) {
        case 'add_collections': {
          assertCollectionsExist(sqlite, request.payload.collectionIds);
          for (const row of rows) {
            attachTagsAndCollectionsInTx(sqlite, row.id, {
              collectionIds: request.payload.collectionIds,
              nowMs,
            });
            sqlite.prepare('UPDATE media SET updated_at = ? WHERE id = ?').run(nowMs, row.id);
          }
          break;
        }
        case 'remove_collections': {
          const delStmt = sqlite.prepare(
            'DELETE FROM collection_media WHERE media_id = ? AND collection_id = ?',
          );
          for (const row of rows) {
            for (const collectionId of new Set(request.payload.collectionIds)) {
              delStmt.run(row.id, collectionId);
            }
            sqlite.prepare('UPDATE media SET updated_at = ? WHERE id = ?').run(nowMs, row.id);
          }
          break;
        }
        case 'add_tags': {
          for (const row of rows) {
            attachTagsAndCollectionsInTx(sqlite, row.id, {
              tags: request.payload.tags,
              nowMs,
            });
            sqlite.prepare('UPDATE media SET updated_at = ? WHERE id = ?').run(nowMs, row.id);
            rebuildMediaFts(sqlite, row.id);
          }
          break;
        }
        case 'remove_tags': {
          const delTagStmt = sqlite.prepare(
            `DELETE FROM media_tags
             WHERE media_id = ?
               AND tag_id IN (SELECT id FROM tags WHERE name = ?)`,
          );
          for (const row of rows) {
            for (const tagName of new Set(request.payload.tags)) {
              delTagStmt.run(row.id, tagName.trim());
            }
            sqlite.prepare('UPDATE media SET updated_at = ? WHERE id = ?').run(nowMs, row.id);
            rebuildMediaFts(sqlite, row.id);
          }
          break;
        }
        case 'set_visibility': {
          const stmt = sqlite.prepare(
            'UPDATE media SET visibility = ?, updated_at = ? WHERE id = ?',
          );
          for (const row of rows) {
            stmt.run(request.payload.visibility, nowMs, row.id);
          }
          break;
        }
        case 'trash': {
          const stmt = sqlite.prepare(
            'UPDATE media SET deleted_at = COALESCE(deleted_at, ?), updated_at = ? WHERE id = ?',
          );
          for (const row of rows) {
            stmt.run(nowMs, nowMs, row.id);
          }
          break;
        }
        case 'restore': {
          const stmt = sqlite.prepare(
            'UPDATE media SET deleted_at = NULL, updated_at = ? WHERE id = ?',
          );
          for (const row of rows) {
            stmt.run(nowMs, row.id);
            rebuildMediaFts(sqlite, row.id);
          }
          break;
        }
        default: {
          const _exhaustive: never = request;
          throw new Error(`Unsupported batch action: ${JSON.stringify(_exhaustive)}`);
        }
      }
    })();
  } catch (err) {
    if (err instanceof InvalidCollectionIdsError) {
      throw new MediaHttpError(400, 'VALIDATION_ERROR', err.message, {
        missingCollectionIds: err.missingIds,
      });
    }
    throw err;
  }

  for (const row of rows) {
    await syncPublicObjects(sqlite, storage, row.id);
  }

  return { affectedCount: rows.length };
}
