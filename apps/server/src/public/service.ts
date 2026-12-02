import {
  PublicCollectionDTOSchema,
  PublicCollectionDetailResponseSchema,
  PublicMediaDetailResponseSchema,
  PublicWallResponseSchema,
  toPublicMediaDTO,
  type PublicCollectionDTO,
  type PublicCollectionDetailQuery,
  type PublicCollectionDetailResponse,
  type PublicMediaDTO,
  type PublicMediaDetailResponse,
  type PublicWallQuery,
  type PublicWallResponse,
} from '@shizuku/shared';

import type { SqliteClient } from '../db/connection.js';
import { searchPublicMedia, type PublicMediaRecordRow } from '../db/search.js';
import { getMediaTags } from '../media/dto.js';
import type { StorageAdapter } from '../storage/types.js';

interface PublicCollectionRow {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly cover_thumb_key: string | null;
  readonly cover_display_key: string | null;
  readonly public_media_count: number;
  readonly sort_order: number;
}

const EFFECTIVE_PUBLIC_MEDIA_PREDICATE = `
  m_check.deleted_at IS NULL
  AND (
    m_check.visibility = 'public'
    OR EXISTS (
      SELECT 1
      FROM collection_media cm_check
      JOIN collections c_check ON c_check.id = cm_check.collection_id
      WHERE cm_check.media_id = m_check.id AND c_check.visibility = 'public'
    )
  )
`;

const PUBLIC_COLLECTION_SELECT = `
  SELECT
    c.id,
    c.slug,
    c.name,
    c.description,
    COALESCE(
      (
        SELECT m_check.thumb_key
        FROM media m_check
        WHERE m_check.id = c.cover_media_id
          AND ${EFFECTIVE_PUBLIC_MEDIA_PREDICATE}
      ),
      (
        SELECT m_latest.thumb_key
        FROM collection_media cm_latest
        JOIN media m_latest ON m_latest.id = cm_latest.media_id
        WHERE cm_latest.collection_id = c.id AND m_latest.deleted_at IS NULL
        ORDER BY cm_latest.added_at DESC, m_latest.created_at DESC, m_latest.id DESC
        LIMIT 1
      )
    ) AS cover_thumb_key,
    COALESCE(
      (
        SELECT m_check.display_key
        FROM media m_check
        WHERE m_check.id = c.cover_media_id
          AND ${EFFECTIVE_PUBLIC_MEDIA_PREDICATE}
      ),
      (
        SELECT m_latest.display_key
        FROM collection_media cm_latest
        JOIN media m_latest ON m_latest.id = cm_latest.media_id
        WHERE cm_latest.collection_id = c.id AND m_latest.deleted_at IS NULL
        ORDER BY cm_latest.added_at DESC, m_latest.created_at DESC, m_latest.id DESC
        LIMIT 1
      )
    ) AS cover_display_key,
    (
      SELECT COUNT(*)
      FROM collection_media cm_cnt
      JOIN media m_cnt ON m_cnt.id = cm_cnt.media_id
      WHERE cm_cnt.collection_id = c.id AND m_cnt.deleted_at IS NULL
    ) AS public_media_count,
    c.sort_order
  FROM collections c
`;

function toPublicCollectionDTO(
  row: PublicCollectionRow,
  storage: StorageAdapter,
): PublicCollectionDTO {
  return PublicCollectionDTOSchema.parse({
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    coverThumbUrl: row.cover_thumb_key ? storage.getPublicUrl(row.cover_thumb_key) : null,
    publicMediaCount: row.public_media_count,
    sortOrder: row.sort_order,
  });
}

function projectPublicMediaRow(
  sqlite: SqliteClient,
  storage: StorageAdapter,
  row: PublicMediaRecordRow,
): PublicMediaDTO {
  const tags = getMediaTags(sqlite, row.id);
  return toPublicMediaDTO({
    id: row.id,
    mediaType: row.media_type,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    width: row.width,
    height: row.height,
    durationMs: row.duration_ms,
    thumbUrl: storage.getPublicUrl(row.thumb_key),
    displayUrl: storage.getPublicUrl(row.display_key),
    thumbhash: row.thumbhash,
    dominantColor: row.dominant_color,
    title: row.title,
    sourceUrl: row.source_url,
    tags,
    createdAt: row.created_at,
  });
}

export function listPublicCollections(
  sqlite: SqliteClient,
  storage: StorageAdapter,
): PublicCollectionDTO[] {
  const rows = sqlite
    .prepare<[], PublicCollectionRow>(
      `${PUBLIC_COLLECTION_SELECT}
       WHERE c.visibility = 'public'
       ORDER BY c.sort_order ASC, c.created_at DESC, c.id DESC`,
    )
    .all();

  return rows.map((row) => toPublicCollectionDTO(row, storage));
}

export function listPublicWall(
  sqlite: SqliteClient,
  storage: StorageAdapter,
  query: PublicWallQuery,
): PublicWallResponse {
  const page = searchPublicMedia(sqlite, {
    scope: { kind: 'wall' },
    q: query.q,
    tag: query.tag,
    cursor: query.cursor,
    limit: query.limit,
  });

  return PublicWallResponseSchema.parse({
    items: page.rows.map((row) => projectPublicMediaRow(sqlite, storage, row)),
    nextCursor: page.nextCursor,
  });
}

export interface PublicCollectionWithOg {
  readonly collection: PublicCollectionDTO;
  readonly ogImageUrl: string | null;
}

export function getPublicCollectionForOg(
  sqlite: SqliteClient,
  storage: StorageAdapter,
  slug: string,
): PublicCollectionWithOg | null {
  const row = sqlite
    .prepare<[string], PublicCollectionRow>(
      `${PUBLIC_COLLECTION_SELECT}
       WHERE c.slug = ? AND c.visibility = 'public'
       LIMIT 1`,
    )
    .get(slug);

  if (row === undefined) {
    return null;
  }

  return {
    collection: toPublicCollectionDTO(row, storage),
    ogImageUrl: row.cover_display_key ? storage.getPublicUrl(row.cover_display_key) : null,
  };
}

export function getPublicCollectionDetail(
  sqlite: SqliteClient,
  storage: StorageAdapter,
  slug: string,
  query: PublicCollectionDetailQuery,
): PublicCollectionDetailResponse | null {
  const found = getPublicCollectionForOg(sqlite, storage, slug);
  if (found === null) {
    return null;
  }

  const page = searchPublicMedia(sqlite, {
    scope: { kind: 'collection', collectionId: found.collection.id },
    q: query.q,
    tag: query.tag,
    cursor: query.cursor,
    limit: query.limit,
  });

  return PublicCollectionDetailResponseSchema.parse({
    collection: found.collection,
    items: page.rows.map((row) => projectPublicMediaRow(sqlite, storage, row)),
    nextCursor: page.nextCursor,
  });
}

export function getPublicMediaDetail(
  sqlite: SqliteClient,
  storage: StorageAdapter,
  mediaId: string,
): PublicMediaDetailResponse | null {
  // Select strictly public columns and enforce effectivePublic predicate in SQL.
  const row = sqlite
    .prepare<[string], PublicMediaRecordRow>(
      `SELECT
        m.id,
        m.media_type,
        m.mime_type,
        m.size_bytes,
        m.width,
        m.height,
        m.duration_ms,
        m.display_key,
        m.thumb_key,
        m.thumbhash,
        m.dominant_color,
        m.title,
        m.source_url,
        m.created_at
      FROM media m
      WHERE m.id = ?
        AND m.deleted_at IS NULL
        AND (
          m.visibility = 'public'
          OR EXISTS (
            SELECT 1
            FROM collection_media cm
            JOIN collections c ON c.id = cm.collection_id
            WHERE cm.media_id = m.id AND c.visibility = 'public'
          )
        )
      LIMIT 1`,
    )
    .get(mediaId);

  if (row === undefined) {
    return null;
  }

  const media = projectPublicMediaRow(sqlite, storage, row);

  const collectionRows = sqlite
    .prepare<[string], PublicCollectionRow>(
      `${PUBLIC_COLLECTION_SELECT}
       WHERE c.visibility = 'public'
         AND EXISTS (
           SELECT 1
           FROM collection_media cm_rel
           WHERE cm_rel.collection_id = c.id AND cm_rel.media_id = ?
         )
       ORDER BY c.sort_order ASC, c.created_at DESC, c.id DESC`,
    )
    .all(row.id);

  return PublicMediaDetailResponseSchema.parse({
    media,
    collections: collectionRows.map((colRow) => toPublicCollectionDTO(colRow, storage)),
  });
}

export function getLatestPublicWallOgImage(
  sqlite: SqliteClient,
  storage: StorageAdapter,
): string | null {
  const row = sqlite
    .prepare<[], { readonly display_key: string }>(
      `SELECT display_key
       FROM media
       WHERE deleted_at IS NULL AND visibility = 'public'
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
    )
    .get();

  return row ? storage.getPublicUrl(row.display_key) : null;
}

export function hasActiveMediaRecord(sqlite: SqliteClient, mediaId: string): boolean {
  const row = sqlite
    .prepare<[string], { readonly found: number }>(
      'SELECT 1 AS found FROM media WHERE id = ? AND deleted_at IS NULL LIMIT 1',
    )
    .get(mediaId);
  return row !== undefined;
}
