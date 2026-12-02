import type { UploadMetadataFields } from '@shizuku/shared';
import { ulid } from 'ulid';

import type { SqliteClient } from '../db/connection.js';
import { rebuildMediaFts } from '../db/fts.js';
import type { MediaRecordRow } from '../db/search.js';
import { getMediaRowById } from './dto.js';

export class InvalidCollectionIdsError extends Error {
  readonly missingIds: readonly string[];

  constructor(missingIds: readonly string[]) {
    super(`Unknown collection IDs: ${missingIds.join(', ')}`);
    this.name = 'InvalidCollectionIdsError';
    this.missingIds = missingIds;
  }
}

export function assertCollectionsExist(
  sqlite: SqliteClient,
  collectionIds: readonly string[] | undefined,
): void {
  if (!collectionIds || collectionIds.length === 0) {
    return;
  }
  const uniqueIds = Array.from(new Set(collectionIds));
  const placeholders = uniqueIds.map(() => '?').join(', ');
  const existing = sqlite
    .prepare<string[], { readonly id: string }>(
      `SELECT id FROM collections WHERE id IN (${placeholders})`,
    )
    .all(...uniqueIds);

  const existingSet = new Set(existing.map((row) => row.id));
  const missing = uniqueIds.filter((id) => !existingSet.has(id));
  if (missing.length > 0) {
    throw new InvalidCollectionIdsError(missing);
  }
}

export function attachTagsAndCollectionsInTx(
  sqlite: SqliteClient,
  mediaId: string,
  options: {
    readonly tags?: readonly string[];
    readonly collectionIds?: readonly string[];
    readonly nowMs: number;
  },
): void {
  if (options.tags && options.tags.length > 0) {
    const insertTagStmt = sqlite.prepare(
      'INSERT OR IGNORE INTO tags (id, name, created_at) VALUES (?, ?, ?)',
    );
    const selectTagStmt = sqlite.prepare<[string], { readonly id: string }>(
      'SELECT id FROM tags WHERE name = ?',
    );
    const linkTagStmt = sqlite.prepare(
      'INSERT OR IGNORE INTO media_tags (media_id, tag_id) VALUES (?, ?)',
    );

    for (const rawName of new Set(options.tags)) {
      const name = rawName.trim();
      if (name.length === 0) {
        continue;
      }
      insertTagStmt.run(ulid(options.nowMs), name, options.nowMs);
      const tagRow = selectTagStmt.get(name);
      if (tagRow !== undefined) {
        linkTagStmt.run(mediaId, tagRow.id);
      }
    }
  }

  if (options.collectionIds && options.collectionIds.length > 0) {
    const linkCollectionStmt = sqlite.prepare(
      'INSERT OR IGNORE INTO collection_media (collection_id, media_id, added_at) VALUES (?, ?, ?)',
    );
    for (const collectionId of new Set(options.collectionIds)) {
      linkCollectionStmt.run(collectionId, mediaId, options.nowMs);
    }
  }
}

function nonEmptyString(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Merges incoming upload metadata/tags/collections into an existing media record inside
 * a SQLite transaction, restoring it automatically if it was in trash (`deleted_at IS NOT NULL`).
 */
export function mergeUploadMetadataInTx(
  sqlite: SqliteClient,
  existing: MediaRecordRow,
  incoming: UploadMetadataFields,
  nowMs: number,
): { readonly row: MediaRecordRow; readonly wasRestored: boolean } {
  assertCollectionsExist(sqlite, incoming.collectionIds);

  const wasRestored = existing.deleted_at !== null;
  const nextTitle = nonEmptyString(existing.title) ?? nonEmptyString(incoming.title);
  const nextNote = nonEmptyString(existing.note) ?? nonEmptyString(incoming.note);
  const nextSourceUrl = nonEmptyString(existing.source_url) ?? nonEmptyString(incoming.sourceUrl);
  const nextSourceApp = nonEmptyString(existing.source_app) ?? nonEmptyString(incoming.sourceApp);

  const incomingOcr = nonEmptyString(incoming.ocrText);
  const nextOcrText = existing.ocr_text.trim().length > 0 ? existing.ocr_text : (incomingOcr ?? '');
  const nextOcrStatus =
    existing.ocr_text.trim().length > 0
      ? existing.ocr_status
      : incomingOcr !== null
        ? (incoming.ocrStatus ?? 'done')
        : (incoming.ocrStatus ?? existing.ocr_status);

  const nextVisibility =
    existing.visibility === 'public' || incoming.visibility === 'public' ? 'public' : 'private';

  sqlite
    .prepare(
      `UPDATE media
       SET title = ?,
           note = ?,
           source_url = ?,
           source_app = ?,
           ocr_text = ?,
           ocr_status = ?,
           visibility = ?,
           deleted_at = NULL,
           updated_at = ?
       WHERE id = ?`,
    )
    .run(
      nextTitle,
      nextNote,
      nextSourceUrl,
      nextSourceApp,
      nextOcrText,
      nextOcrStatus,
      nextVisibility,
      nowMs,
      existing.id,
    );

  attachTagsAndCollectionsInTx(sqlite, existing.id, {
    tags: incoming.tags,
    collectionIds: incoming.collectionIds,
    nowMs,
  });

  rebuildMediaFts(sqlite, existing.id);

  const updatedRow = getMediaRowById(sqlite, existing.id);
  if (updatedRow === null) {
    throw new Error(`Media record ${existing.id} disappeared during merge`);
  }

  return { row: updatedRow, wasRestored };
}
