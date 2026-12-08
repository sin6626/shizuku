import {
  AdminCollectionDTOSchema,
  PRESIGNED_GET_TTL_SECONDS,
  SLUG_REGEX,
  TagSummarySchema,
  type AdminCollectionDTO,
  type ApiErrorCode,
  type CollectionCreateInput,
  type CollectionUpdateInput,
  type TagSummary,
  type Visibility,
} from '@shizuku/shared';
import { ulid } from 'ulid';

import type { SqliteClient } from '../db/connection.js';
import type { StorageRouter } from '../storage/registry.js';
import { syncPublicObjects } from '../storage/sync.js';

export class CollectionHttpError extends Error {
  readonly status: 400 | 404 | 409;
  readonly code: ApiErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    status: 400 | 404 | 409,
    code: ApiErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CollectionHttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface CollectionWithStatsRow {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly cover_media_id: string | null;
  readonly cover_thumb_key: string | null;
  readonly cover_storage_profile_id: string | null;
  readonly visibility: Visibility;
  readonly sort_order: number;
  readonly media_count: number;
  readonly created_at: number;
  readonly updated_at: number;
}

const COLLECTION_WITH_STATS_SELECT = `
  SELECT
    c.id,
    c.slug,
    c.name,
    c.description,
    c.cover_media_id,
    m_cover.thumb_key AS cover_thumb_key,
    m_cover.storage_profile_id AS cover_storage_profile_id,
    c.visibility,
    c.sort_order,
    (
      SELECT COUNT(*)
      FROM collection_media cm_cnt
      JOIN media m_cnt ON m_cnt.id = cm_cnt.media_id
      WHERE cm_cnt.collection_id = c.id AND m_cnt.deleted_at IS NULL
    ) AS media_count,
    c.created_at,
    c.updated_at
  FROM collections c
  LEFT JOIN media m_cover ON m_cover.id = COALESCE(
    (SELECT cm_cover.id FROM media cm_cover WHERE cm_cover.id = c.cover_media_id AND cm_cover.deleted_at IS NULL),
    (
      SELECT m_latest.id
      FROM collection_media cm_latest
      JOIN media m_latest ON m_latest.id = cm_latest.media_id
      WHERE cm_latest.collection_id = c.id AND m_latest.deleted_at IS NULL
      ORDER BY cm_latest.added_at DESC, m_latest.created_at DESC
      LIMIT 1
    )
  )
`;

function isSqliteUniqueError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const record = err as { readonly code?: unknown; readonly message?: unknown };
  if (record.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    return true;
  }
  return typeof record.message === 'string' && /UNIQUE constraint failed/i.test(record.message);
}

function slugifyName(name: string, fallbackId: string): string {
  const ascii = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  if (ascii.length > 0 && SLUG_REGEX.test(ascii)) {
    return ascii;
  }
  return `col-${fallbackId.slice(-10).toLowerCase()}`;
}

function assertCoverMediaValid(sqlite: SqliteClient, coverMediaId: string | null | undefined): void {
  if (!coverMediaId) {
    return;
  }
  const row = sqlite
    .prepare<[string], { readonly id: string }>(
      'SELECT id FROM media WHERE id = ? AND deleted_at IS NULL',
    )
    .get(coverMediaId);
  if (row === undefined) {
    throw new CollectionHttpError(
      400,
      'VALIDATION_ERROR',
      `Cover media "${coverMediaId}" does not exist or is in trash`,
    );
  }
}

async function mapCollectionRowToAdminDTO(
  router: StorageRouter,
  row: CollectionWithStatsRow,
): Promise<AdminCollectionDTO> {
  const coverThumbUrl =
    row.cover_thumb_key !== null
      ? await router.forProfile(row.cover_storage_profile_id).createPresignedGetUrl({
          bucket: 'private',
          key: row.cover_thumb_key,
          expiresInSeconds: PRESIGNED_GET_TTL_SECONDS,
          stableBucket: true,
        })
      : null;

  return AdminCollectionDTOSchema.parse({
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    coverMediaId: row.cover_media_id,
    coverThumbUrl,
    visibility: row.visibility,
    sortOrder: row.sort_order,
    mediaCount: row.media_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

export async function listAdminCollections(
  sqlite: SqliteClient,
  storage: StorageRouter,
): Promise<AdminCollectionDTO[]> {
  const rows = sqlite
    .prepare<[], CollectionWithStatsRow>(
      `${COLLECTION_WITH_STATS_SELECT}
       ORDER BY c.sort_order ASC, c.created_at DESC`,
    )
    .all();

  return Promise.all(rows.map((row) => mapCollectionRowToAdminDTO(storage, row)));
}

export async function listAdminCollectionsForMedia(
  sqlite: SqliteClient,
  storage: StorageRouter,
  mediaId: string,
): Promise<AdminCollectionDTO[]> {
  const rows = sqlite
    .prepare<[string], CollectionWithStatsRow>(
      `${COLLECTION_WITH_STATS_SELECT}
       JOIN collection_media cm_filter ON cm_filter.collection_id = c.id
       WHERE cm_filter.media_id = ?
       ORDER BY c.sort_order ASC, c.created_at DESC`,
    )
    .all(mediaId);

  return Promise.all(rows.map((row) => mapCollectionRowToAdminDTO(storage, row)));
}

async function getAdminCollectionById(
  sqlite: SqliteClient,
  storage: StorageRouter,
  collectionId: string,
): Promise<AdminCollectionDTO | null> {
  const row = sqlite
    .prepare<[string], CollectionWithStatsRow>(
      `${COLLECTION_WITH_STATS_SELECT}
       WHERE c.id = ?`,
    )
    .get(collectionId);
  if (row === undefined) {
    return null;
  }
  return mapCollectionRowToAdminDTO(storage, row);
}

export async function createAdminCollection(
  sqlite: SqliteClient,
  storage: StorageRouter,
  input: CollectionCreateInput,
  nowMs: number,
): Promise<AdminCollectionDTO> {
  assertCoverMediaValid(sqlite, input.coverMediaId);

  const id = ulid(nowMs);
  const slug = input.slug ?? slugifyName(input.name, id);

  try {
    sqlite
      .prepare(
        `INSERT INTO collections (id, slug, name, description, cover_media_id, visibility, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        slug,
        input.name,
        input.description,
        input.coverMediaId ?? null,
        input.visibility,
        input.sortOrder,
        nowMs,
        nowMs,
      );
  } catch (err) {
    if (isSqliteUniqueError(err)) {
      throw new CollectionHttpError(409, 'CONFLICT', `Collection slug "${slug}" already exists`);
    }
    throw err;
  }

  const created = await getAdminCollectionById(sqlite, storage, id);
  if (created === null) {
    throw new Error(`Created collection ${id} could not be reloaded`);
  }
  return created;
}

export async function updateAdminCollection(
  sqlite: SqliteClient,
  storage: StorageRouter,
  collectionId: string,
  input: CollectionUpdateInput,
  nowMs: number,
): Promise<AdminCollectionDTO> {
  const existing = sqlite
    .prepare<
      [string],
      {
        readonly id: string;
        readonly slug: string;
        readonly name: string;
        readonly description: string;
        readonly cover_media_id: string | null;
        readonly visibility: Visibility;
        readonly sort_order: number;
      }
    >(
      'SELECT id, slug, name, description, cover_media_id, visibility, sort_order FROM collections WHERE id = ?',
    )
    .get(collectionId);

  if (existing === undefined) {
    throw new CollectionHttpError(404, 'NOT_FOUND', 'Collection not found');
  }

  if (input.coverMediaId !== undefined) {
    assertCoverMediaValid(sqlite, input.coverMediaId);
  }

  const nextSlug = input.slug ?? existing.slug;
  const nextName = input.name ?? existing.name;
  const nextDescription = input.description ?? existing.description;
  const nextCoverMediaId =
    input.coverMediaId !== undefined ? input.coverMediaId : existing.cover_media_id;
  const nextVisibility = input.visibility ?? existing.visibility;
  const nextSortOrder = input.sortOrder ?? existing.sort_order;
  const visibilityChanged = nextVisibility !== existing.visibility;

  try {
    sqlite
      .prepare(
        `UPDATE collections
         SET slug = ?, name = ?, description = ?, cover_media_id = ?, visibility = ?, sort_order = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextSlug,
        nextName,
        nextDescription,
        nextCoverMediaId,
        nextVisibility,
        nextSortOrder,
        nowMs,
        collectionId,
      );
  } catch (err) {
    if (isSqliteUniqueError(err)) {
      throw new CollectionHttpError(409, 'CONFLICT', `Collection slug "${nextSlug}" already exists`);
    }
    throw err;
  }

  if (visibilityChanged) {
    const memberMediaIds = sqlite
      .prepare<[string], { readonly media_id: string }>(
        'SELECT media_id FROM collection_media WHERE collection_id = ?',
      )
      .all(collectionId)
      .map((row) => row.media_id);

    for (const mediaId of memberMediaIds) {
      await syncPublicObjects(sqlite, storage, mediaId);
    }
  }

  const updated = await getAdminCollectionById(sqlite, storage, collectionId);
  if (updated === null) {
    throw new Error(`Updated collection ${collectionId} could not be reloaded`);
  }
  return updated;
}

export async function deleteAdminCollection(
  sqlite: SqliteClient,
  storage: StorageRouter,
  collectionId: string,
): Promise<{ readonly id: string; readonly deleted: true }> {
  const existing = sqlite
    .prepare<[string], { readonly id: string }>('SELECT id FROM collections WHERE id = ?')
    .get(collectionId);

  if (existing === undefined) {
    throw new CollectionHttpError(404, 'NOT_FOUND', 'Collection not found');
  }

  // Record all member media BEFORE cascade delete so we can revoke stale public copies afterward.
  const memberMediaIds = sqlite
    .prepare<[string], { readonly media_id: string }>(
      'SELECT media_id FROM collection_media WHERE collection_id = ?',
    )
    .all(collectionId)
    .map((row) => row.media_id);

  sqlite.prepare('DELETE FROM collections WHERE id = ?').run(collectionId);

  for (const mediaId of memberMediaIds) {
    await syncPublicObjects(sqlite, storage, mediaId);
  }

  return { id: collectionId, deleted: true };
}

export function listAdminTags(sqlite: SqliteClient): TagSummary[] {
  const rows = sqlite
    .prepare<[], { readonly id: string; readonly name: string; readonly media_count: number }>(
      `SELECT
         t.id,
         t.name,
         COUNT(CASE WHEN m.deleted_at IS NULL THEN 1 END) AS media_count
       FROM tags t
       LEFT JOIN media_tags mt ON mt.tag_id = t.id
       LEFT JOIN media m ON m.id = mt.media_id
       GROUP BY t.id, t.name
       ORDER BY media_count DESC, t.name ASC`,
    )
    .all();

  return rows.map((row) =>
    TagSummarySchema.parse({
      id: row.id,
      name: row.name,
      mediaCount: row.media_count,
    }),
  );
}
