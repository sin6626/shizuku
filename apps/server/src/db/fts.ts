import type { SqliteClient } from './connection.js';

interface MediaFtsSourceRow {
  readonly id: string;
  readonly title: string | null;
  readonly note: string | null;
  readonly ocr_text: string;
  readonly agent_summary: string;
}

interface TagNameRow {
  readonly name: string;
}

function syncSingleMediaFts(sqlite: SqliteClient, mediaId: string): void {
  sqlite.prepare('DELETE FROM media_fts WHERE media_id = ?').run(mediaId);

  const row = sqlite
    .prepare<[string], MediaFtsSourceRow>(
      'SELECT id, title, note, ocr_text, agent_summary FROM media WHERE id = ?',
    )
    .get(mediaId);

  if (row === undefined) {
    return;
  }

  const tagRows = sqlite
    .prepare<[string], TagNameRow>(
      `SELECT t.name
       FROM media_tags mt
       JOIN tags t ON t.id = mt.tag_id
       WHERE mt.media_id = ?
       ORDER BY t.name ASC`,
    )
    .all(mediaId);

  const tagsText = tagRows.map((tag) => tag.name).join(' ');

  sqlite
    .prepare(
      `INSERT INTO media_fts (media_id, title, note, ocr_text, agent_summary, tags_text)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.id,
      row.title ?? '',
      row.note ?? '',
      row.ocr_text,
      row.agent_summary,
      tagsText,
    );
}

/**
 * Idempotently rebuilds the FTS5 index row for one media item.
 * Reuses the active SQLite transaction when called inside one, or opens a transaction otherwise.
 */
export function rebuildMediaFts(sqlite: SqliteClient, mediaId: string): void {
  if (sqlite.inTransaction) {
    syncSingleMediaFts(sqlite, mediaId);
    return;
  }

  sqlite.transaction(() => {
    syncSingleMediaFts(sqlite, mediaId);
  })();
}

/**
 * Rebuilds the entire media_fts table from authoritative media and media_tags tables.
 */
export function rebuildAllMediaFts(sqlite: SqliteClient): void {
  const rebuild = () => {
    sqlite.exec('DELETE FROM media_fts');
    const ids = sqlite
      .prepare<[], { readonly id: string }>('SELECT id FROM media ORDER BY created_at ASC, id ASC')
      .all();

    for (const row of ids) {
      syncSingleMediaFts(sqlite, row.id);
    }
  };

  if (sqlite.inTransaction) {
    rebuild();
    return;
  }

  sqlite.transaction(rebuild)();
}
