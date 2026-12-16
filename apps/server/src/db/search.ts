import {
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  type IngestSource,
  type MediaType,
  type OcrStatus,
  type TrashFilter,
  type Visibility,
} from '@shizuku/shared';

import type { SqliteClient } from './connection.js';

export interface MediaRecordRow {
  readonly id: string;
  readonly sha256: string;
  readonly media_type: MediaType;
  readonly mime_type: string;
  readonly size_bytes: number;
  readonly width: number;
  readonly height: number;
  readonly duration_ms: number | null;
  readonly original_key: string;
  readonly display_key: string;
  readonly thumb_key: string;
  readonly poster_key: string | null;
  readonly public_synced: number;
  readonly thumbhash: string;
  readonly dominant_color: string | null;
  readonly title: string | null;
  readonly note: string | null;
  readonly source_url: string | null;
  readonly source_app: string | null;
  readonly ingest_source: IngestSource;
  readonly ocr_text: string;
  readonly ocr_status: OcrStatus;
  readonly agent_summary: string;
  readonly ext_metadata: string;
  readonly visibility: Visibility;
  readonly storage_profile_id: string | null;
  readonly created_at: number;
  readonly updated_at: number;
  readonly deleted_at: number | null;
}

export interface PublicMediaRecordRow {
  readonly id: string;
  readonly media_type: MediaType;
  readonly mime_type: string;
  readonly size_bytes: number;
  readonly width: number;
  readonly height: number;
  readonly duration_ms: number | null;
  readonly display_key: string;
  readonly thumb_key: string;
  readonly thumbhash: string;
  readonly dominant_color: string | null;
  readonly title: string | null;
  readonly source_url: string | null;
  readonly storage_profile_id: string | null;
  readonly created_at: number;
}

export interface MediaCursor {
  readonly createdAt: number;
  readonly id: string;
}

export interface MediaSearchPage<TRow = MediaRecordRow> {
  readonly rows: TRow[];
  readonly nextCursor: string | null;
  readonly total?: number;
}

export class InvalidCursorError extends Error {
  constructor(message = 'Invalid pagination cursor') {
    super(message);
    this.name = 'InvalidCursorError';
  }
}

export interface AdminMediaSearchOptions {
  readonly q?: string;
  readonly collection?: string;
  readonly tag?: string;
  readonly mediaType?: MediaType;
  readonly visibility?: Visibility;
  readonly sourceApp?: string;
  readonly from?: number;
  readonly to?: number;
  readonly unorganized?: boolean;
  readonly trash?: TrashFilter;
  readonly cursor?: string;
  readonly limit?: number;
}

export type PublicMediaSearchScope =
  | { readonly kind: 'wall' }
  | { readonly kind: 'collection'; readonly collectionId: string };

export interface PublicMediaSearchOptions {
  readonly scope: PublicMediaSearchScope;
  readonly q?: string;
  readonly tag?: string;
  readonly cursor?: string;
  readonly limit?: number;
}

const MEDIA_SELECT_COLUMNS = `
  m.id,
  m.sha256,
  m.media_type,
  m.mime_type,
  m.size_bytes,
  m.width,
  m.height,
  m.duration_ms,
  m.original_key,
  m.display_key,
  m.thumb_key,
  m.poster_key,
  m.public_synced,
  m.thumbhash,
  m.dominant_color,
  m.title,
  m.note,
  m.source_url,
  m.source_app,
  m.ingest_source,
  m.ocr_text,
  m.ocr_status,
  m.agent_summary,
  m.ext_metadata,
  m.visibility,
  m.storage_profile_id,
  m.created_at,
  m.updated_at,
  m.deleted_at
`;

const PUBLIC_MEDIA_SELECT_COLUMNS = `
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
  m.storage_profile_id,
  m.created_at
`;

export function encodeMediaCursor(cursor: MediaCursor): string {
  return Buffer.from(`${cursor.createdAt}:${cursor.id}`, 'utf8').toString('base64url');
}

export function decodeMediaCursor(encoded: string): MediaCursor | null {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(encoded)) {
    return null;
  }

  const decoded = Buffer.from(encoded, 'base64url').toString('utf8');
  const separatorIndex = decoded.indexOf(':');
  if (separatorIndex <= 0 || separatorIndex === decoded.length - 1) {
    return null;
  }

  const rawTs = decoded.slice(0, separatorIndex);
  const id = decoded.slice(separatorIndex + 1);
  if (!/^\d+$/.test(rawTs) || id.length === 0) {
    return null;
  }

  const createdAt = Number(rawTs);
  if (!Number.isSafeInteger(createdAt) || createdAt < 0) {
    return null;
  }

  return { createdAt, id };
}

export function splitSearchTerms(rawQuery: string | undefined): {
  readonly shortTerms: string[];
  readonly trigramTerms: string[];
} {
  if (!rawQuery) {
    return { shortTerms: [], trigramTerms: [] };
  }

  const sanitized = rawQuery.replace(/\p{Cc}/gu, ' ');
  const seen = new Set<string>();
  const shortTerms: string[] = [];
  const trigramTerms: string[] = [];

  for (const part of sanitized.trim().split(/\s+/)) {
    if (part.length === 0 || seen.has(part)) {
      continue;
    }
    seen.add(part);

    const codePointLength = Array.from(part).length;
    if (codePointLength >= 3) {
      trigramTerms.push(part);
    } else {
      shortTerms.push(part);
    }
  }

  return { shortTerms, trigramTerms };
}

export function escapeLikePattern(term: string): string {
  return term.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

export function escapeFtsPhrase(term: string): string {
  return `"${term.replace(/\p{Cc}/gu, '').replace(/"/g, '""')}"`;
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_PAGE_LIMIT;
  }
  return Math.max(1, Math.min(MAX_PAGE_LIMIT, Math.trunc(limit)));
}

function applyCursorFilter(
  cursor: string | undefined,
  whereClauses: string[],
  params: unknown[],
): void {
  if (cursor === undefined) {
    return;
  }
  const parsed = decodeMediaCursor(cursor);
  if (parsed === null) {
    throw new InvalidCursorError();
  }
  whereClauses.push('(m.created_at < ? OR (m.created_at = ? AND m.id < ?))');
  params.push(parsed.createdAt, parsed.createdAt, parsed.id);
}

function paginateRows<TRow extends { readonly id: string; readonly created_at: number }>(
  rows: TRow[],
  limit: number,
): MediaSearchPage<TRow> {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow !== undefined
      ? encodeMediaCursor({ createdAt: lastRow.created_at, id: lastRow.id })
      : null;

  return { rows: pageRows, nextCursor };
}

/**
 * Full-scope admin/agent search across title, note, ocr_text, agent_summary, and tags.
 * Routes 1-2 codepoint terms to escaped LIKE and 3+ codepoint terms to FTS5 trigram.
 */
export function searchAdminMedia(
  sqlite: SqliteClient,
  options: AdminMediaSearchOptions = {},
): MediaSearchPage {
  const limit = clampLimit(options.limit);
  const whereClauses: string[] = [];
  const params: unknown[] = [];

  const trashMode: TrashFilter = options.trash ?? 'exclude';
  if (trashMode === 'exclude') {
    whereClauses.push('m.deleted_at IS NULL');
  } else if (trashMode === 'only') {
    whereClauses.push('m.deleted_at IS NOT NULL');
  }

  if (options.visibility !== undefined) {
    whereClauses.push('m.visibility = ?');
    params.push(options.visibility);
  }

  if (options.mediaType !== undefined) {
    whereClauses.push('m.media_type = ?');
    params.push(options.mediaType);
  }

  if (options.sourceApp !== undefined) {
    whereClauses.push('m.source_app = ?');
    params.push(options.sourceApp);
  }

  if (options.from !== undefined) {
    whereClauses.push('m.created_at >= ?');
    params.push(options.from);
  }

  if (options.to !== undefined) {
    whereClauses.push('m.created_at <= ?');
    params.push(options.to);
  }

  if (options.collection !== undefined) {
    whereClauses.push(
      `EXISTS (
        SELECT 1
        FROM collection_media cm
        JOIN collections c ON c.id = cm.collection_id
        WHERE cm.media_id = m.id AND (c.id = ? OR c.slug = ?)
      )`,
    );
    params.push(options.collection, options.collection);
  }

  if (options.unorganized === true) {
    whereClauses.push(
      'NOT EXISTS (SELECT 1 FROM collection_media cm WHERE cm.media_id = m.id)',
    );
  } else if (options.unorganized === false) {
    whereClauses.push('EXISTS (SELECT 1 FROM collection_media cm WHERE cm.media_id = m.id)');
  }

  if (options.tag !== undefined) {
    whereClauses.push(
      `EXISTS (
        SELECT 1
        FROM media_tags mt
        JOIN tags t ON t.id = mt.tag_id
        WHERE mt.media_id = m.id AND t.name = ?
      )`,
    );
    params.push(options.tag);
  }

  const { shortTerms, trigramTerms } = splitSearchTerms(options.q);

  if (trigramTerms.length > 0) {
    const matchExpr = trigramTerms.map((term) => escapeFtsPhrase(term)).join(' AND ');
    whereClauses.push(
      'm.id IN (SELECT media_id FROM media_fts WHERE media_fts MATCH ?)',
    );
    params.push(matchExpr);
  }

  for (const term of shortTerms) {
    const pattern = `%${escapeLikePattern(term)}%`;
    whereClauses.push(
      `(
        COALESCE(m.title, '') LIKE ? ESCAPE '\\'
        OR COALESCE(m.note, '') LIKE ? ESCAPE '\\'
        OR m.ocr_text LIKE ? ESCAPE '\\'
        OR m.agent_summary LIKE ? ESCAPE '\\'
        OR EXISTS (
          SELECT 1
          FROM media_tags mt
          JOIN tags t ON t.id = mt.tag_id
          WHERE mt.media_id = m.id AND t.name LIKE ? ESCAPE '\\'
        )
      )`,
    );
    params.push(pattern, pattern, pattern, pattern, pattern);
  }

  const countWhereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
  const countRow = sqlite
    .prepare<unknown[], { readonly total: number }>(`SELECT COUNT(*) AS total FROM media m ${countWhereSql}`)
    .get(...params);
  const total = countRow?.total ?? 0;

  applyCursorFilter(options.cursor, whereClauses, params);

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
  const sql = `
    SELECT ${MEDIA_SELECT_COLUMNS}
    FROM media m
    ${whereSql}
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT ?
  `;
  params.push(limit + 1);

  const rows = sqlite.prepare<unknown[], MediaRecordRow>(sql).all(...params);
  return { ...paginateRows(rows, limit), total };
}

/**
 * Strictly isolated public search for the public wall and public collections.
 * Selects and filters ONLY public columns (title, tags_text) and never touches
 * private columns (note, ocr_text, agent_summary, original_key).
 */
export function searchPublicMedia(
  sqlite: SqliteClient,
  options: PublicMediaSearchOptions,
): MediaSearchPage<PublicMediaRecordRow> & { readonly total: number } {
  const limit = clampLimit(options.limit);
  const whereClauses: string[] = ['m.deleted_at IS NULL'];
  const params: unknown[] = [];

  if (options.scope.kind === 'wall') {
    whereClauses.push("m.visibility = 'public'");
  } else {
    whereClauses.push(
      `EXISTS (
        SELECT 1
        FROM collection_media cm
        JOIN collections c ON c.id = cm.collection_id
        WHERE cm.media_id = m.id AND c.id = ? AND c.visibility = 'public'
      )`,
    );
    params.push(options.scope.collectionId);
  }

  if (options.tag !== undefined) {
    whereClauses.push(
      `EXISTS (
        SELECT 1
        FROM media_tags mt
        JOIN tags t ON t.id = mt.tag_id
        WHERE mt.media_id = m.id AND t.name = ?
      )`,
    );
    params.push(options.tag);
  }

  const { shortTerms, trigramTerms } = splitSearchTerms(options.q);

  if (trigramTerms.length > 0) {
    // Prefix every term explicitly with `{title tags_text} :` so AND never widens to private columns.
    const matchExpr = trigramTerms
      .map((term) => `{title tags_text} : ${escapeFtsPhrase(term)}`)
      .join(' AND ');
    whereClauses.push(
      'm.id IN (SELECT media_id FROM media_fts WHERE media_fts MATCH ?)',
    );
    params.push(matchExpr);
  }

  for (const term of shortTerms) {
    const pattern = `%${escapeLikePattern(term)}%`;
    whereClauses.push(
      `(
        COALESCE(m.title, '') LIKE ? ESCAPE '\\'
        OR EXISTS (
          SELECT 1
          FROM media_tags mt
          JOIN tags t ON t.id = mt.tag_id
          WHERE mt.media_id = m.id AND t.name LIKE ? ESCAPE '\\'
        )
      )`,
    );
    params.push(pattern, pattern);
  }

  const countRow = sqlite
    .prepare<unknown[], { readonly total: number }>(
      `SELECT COUNT(*) AS total FROM media m WHERE ${whereClauses.join(' AND ')}`,
    )
    .get(...params);
  const total = countRow?.total ?? 0;

  applyCursorFilter(options.cursor, whereClauses, params);

  const sql = `
    SELECT ${PUBLIC_MEDIA_SELECT_COLUMNS}
    FROM media m
    WHERE ${whereClauses.join(' AND ')}
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT ?
  `;
  params.push(limit + 1);

  const rows = sqlite.prepare<unknown[], PublicMediaRecordRow>(sql).all(...params);
  return { ...paginateRows(rows, limit), total };
}
