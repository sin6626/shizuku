import {
  AdminMediaDTOSchema,
  PRESIGNED_GET_TTL_SECONDS,
  type AdminMediaDTO,
} from '@shizuku/shared';

import type { SqliteClient } from '../db/connection.js';
import type { MediaRecordRow } from '../db/search.js';
import type { StorageRouter } from '../storage/registry.js';

function parseExtMetadata(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export function getMediaTags(sqlite: SqliteClient, mediaId: string): string[] {
  return sqlite
    .prepare<[string], { readonly name: string }>(
      `SELECT t.name
       FROM media_tags mt
       JOIN tags t ON t.id = mt.tag_id
       WHERE mt.media_id = ?
       ORDER BY t.name ASC`,
    )
    .all(mediaId)
    .map((row) => row.name);
}

export function getMediaCollectionIds(sqlite: SqliteClient, mediaId: string): string[] {
  return sqlite
    .prepare<[string], { readonly collection_id: string }>(
      `SELECT collection_id
       FROM collection_media
       WHERE media_id = ?
       ORDER BY added_at ASC`,
    )
    .all(mediaId)
    .map((row) => row.collection_id);
}

export function getMediaRowById(sqlite: SqliteClient, mediaId: string): MediaRecordRow | null {
  const row = sqlite
    .prepare<[string], MediaRecordRow>(
      `SELECT
        id, sha256, media_type, mime_type, size_bytes, width, height, duration_ms,
        original_key, display_key, thumb_key, poster_key, public_synced, thumbhash,
        dominant_color, title, note, source_url, source_app, ingest_source, ocr_text,
        ocr_status, agent_summary, ext_metadata, visibility, storage_profile_id,
        created_at, updated_at, deleted_at
       FROM media
       WHERE id = ?`,
    )
    .get(mediaId);
  return row ?? null;
}

export function getMediaRowBySha256(sqlite: SqliteClient, sha256: string): MediaRecordRow | null {
  const row = sqlite
    .prepare<[string], MediaRecordRow>(
      `SELECT
        id, sha256, media_type, mime_type, size_bytes, width, height, duration_ms,
        original_key, display_key, thumb_key, poster_key, public_synced, thumbhash,
        dominant_color, title, note, source_url, source_app, ingest_source, ocr_text,
        ocr_status, agent_summary, ext_metadata, visibility, storage_profile_id,
        created_at, updated_at, deleted_at
       FROM media
       WHERE sha256 = ?`,
    )
    .get(sha256);
  return row ?? null;
}

export async function buildAdminMediaDTO(
  sqlite: SqliteClient,
  router: StorageRouter,
  row: MediaRecordRow,
  options: { readonly includeOriginalUrl?: boolean; readonly urlTtlSeconds?: number } = {},
): Promise<AdminMediaDTO> {
  const storage = router.forProfile(row.storage_profile_id);
  const expiresInSeconds = options.urlTtlSeconds ?? PRESIGNED_GET_TTL_SECONDS;
  const tags = getMediaTags(sqlite, row.id);
  const collectionIds = getMediaCollectionIds(sqlite, row.id);

  const [thumbUrl, displayUrl, originalUrl] = await Promise.all([
    storage.createPresignedGetUrl({
      bucket: 'private',
      key: row.thumb_key,
      expiresInSeconds,
      stableBucket: true,
    }),
    storage.createPresignedGetUrl({
      bucket: 'private',
      key: row.display_key,
      expiresInSeconds,
      stableBucket: true,
    }),
    options.includeOriginalUrl
      ? storage.createPresignedGetUrl({
          bucket: 'private',
          key: row.original_key,
          expiresInSeconds,
          stableBucket: true,
          downloadFilename: row.title ? `${row.title}.${row.original_key.split('.').pop() ?? 'bin'}` : undefined,
        })
      : Promise.resolve(undefined),
  ]);

  return AdminMediaDTOSchema.parse({
    id: row.id,
    sha256: row.sha256,
    mediaType: row.media_type,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    width: row.width,
    height: row.height,
    durationMs: row.duration_ms,
    thumbUrl,
    displayUrl,
    ...(originalUrl !== undefined ? { originalUrl } : {}),
    thumbhash: row.thumbhash,
    dominantColor: row.dominant_color,
    title: row.title,
    note: row.note,
    sourceUrl: row.source_url,
    sourceApp: row.source_app,
    ingestSource: row.ingest_source,
    ocrText: row.ocr_text,
    ocrStatus: row.ocr_status,
    agentSummary: row.agent_summary,
    extMetadata: parseExtMetadata(row.ext_metadata),
    visibility: row.visibility,
    publicSynced: row.public_synced === 1,
    tags,
    collectionIds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  });
}
