import type { SqliteClient } from './connection.js';

const MIGRATION_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS media (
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
  )`,
  `CREATE TABLE IF NOT EXISTS collections (
    id              TEXT PRIMARY KEY,
    slug            TEXT UNIQUE NOT NULL,
    name            TEXT NOT NULL,
    description     TEXT NOT NULL DEFAULT '',
    cover_media_id  TEXT REFERENCES media(id) ON DELETE SET NULL,
    visibility      TEXT NOT NULL DEFAULT 'private',
    sort_order      INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS collection_media (
    collection_id   TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    media_id        TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    added_at        INTEGER NOT NULL,
    PRIMARY KEY (collection_id, media_id)
  )`,
  `CREATE TABLE IF NOT EXISTS tags (
    id              TEXT PRIMARY KEY,
    name            TEXT UNIQUE NOT NULL,
    created_at      INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS media_tags (
    media_id        TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
    tag_id          TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (media_id, tag_id)
  )`,
  `CREATE TABLE IF NOT EXISTS api_tokens (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    token_prefix    TEXT NOT NULL,
    token_hash      TEXT UNIQUE NOT NULL,
    scopes          TEXT NOT NULL,
    last_used_at    INTEGER,
    created_at      INTEGER NOT NULL,
    revoked_at      INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id              TEXT PRIMARY KEY,
    token_hash      TEXT UNIQUE NOT NULL,
    expires_at      INTEGER NOT NULL,
    created_at      INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS uploads (
    id              TEXT PRIMARY KEY,
    sha256          TEXT NOT NULL,
    size_bytes      INTEGER NOT NULL,
    mime_type       TEXT NOT NULL,
    meta_json       TEXT NOT NULL DEFAULT '{}',
    created_at      INTEGER NOT NULL,
    expires_at      INTEGER NOT NULL
  )`,
  // One row (id = 1): who keeps the wall. Shown name = custom_name ?? login_name
  `CREATE TABLE IF NOT EXISTS site_owner (
    id              INTEGER PRIMARY KEY CHECK (id = 1),
    login_name      TEXT,
    custom_name     TEXT,
    avatar_key      TEXT,
    avatar_provider TEXT,
    updated_at      INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS idx_media_list
    ON media (deleted_at, visibility, created_at DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_collection_media_media
    ON collection_media (media_id, collection_id)`,
  `CREATE INDEX IF NOT EXISTS idx_media_tags_tag
    ON media_tags (tag_id, media_id)`,
  `CREATE INDEX IF NOT EXISTS idx_collections_public
    ON collections (visibility, sort_order ASC, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_expires
    ON sessions (expires_at)`,
  `CREATE INDEX IF NOT EXISTS idx_uploads_expires
    ON uploads (expires_at)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS media_fts USING fts5 (
    media_id UNINDEXED,
    title,
    note,
    ocr_text,
    agent_summary,
    tags_text,
    tokenize = 'trigram'
  )`,
];

const STORAGE_PROFILES_TABLE_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS storage_profiles (
    id                TEXT PRIMARY KEY,
    name              TEXT NOT NULL,
    provider          TEXT NOT NULL DEFAULT 's3',
    endpoint          TEXT NOT NULL,
    region            TEXT NOT NULL DEFAULT 'auto',
    force_path_style  INTEGER NOT NULL DEFAULT 1 CHECK (force_path_style IN (0, 1)),
    access_key_id     TEXT NOT NULL,
    secret_ciphertext TEXT NOT NULL,
    private_bucket    TEXT NOT NULL,
    public_bucket     TEXT NOT NULL,
    public_base_url   TEXT NOT NULL,
    is_active         INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
    created_at        INTEGER NOT NULL,
    updated_at        INTEGER NOT NULL,
    CHECK (private_bucket <> public_bucket)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_storage_profiles_active
    ON storage_profiles (is_active) WHERE is_active = 1`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_storage_profiles_name
    ON storage_profiles (name)`,
];

const STORAGE_PROFILE_REF_INDEX_STATEMENTS: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS idx_media_storage_profile
    ON media (storage_profile_id) WHERE storage_profile_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS idx_uploads_storage_profile
    ON uploads (storage_profile_id) WHERE storage_profile_id IS NOT NULL`,
];

function addColumnIfMissing(
  sqlite: SqliteClient,
  table: 'media' | 'uploads',
  column: string,
  ddl: string,
): void {
  const exists = sqlite
    .prepare<[], { readonly name: string }>(`PRAGMA table_info(${table})`)
    .all()
    .some((col) => col.name === column);
  if (!exists) {
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}

/**
 * Applies all core tables, indexes, and the FTS5 trigram virtual table idempotently.
 */
export function runMigrations(sqlite: SqliteClient): void {
  const apply = () => {
    for (const statement of MIGRATION_STATEMENTS) {
      sqlite.exec(statement);
    }
    for (const statement of STORAGE_PROFILES_TABLE_STATEMENTS) {
      sqlite.exec(statement);
    }
    addColumnIfMissing(
      sqlite,
      'media',
      'storage_profile_id',
      'storage_profile_id TEXT REFERENCES storage_profiles(id)',
    );
    addColumnIfMissing(
      sqlite,
      'uploads',
      'storage_profile_id',
      'storage_profile_id TEXT REFERENCES storage_profiles(id)',
    );
    for (const statement of STORAGE_PROFILE_REF_INDEX_STATEMENTS) {
      sqlite.exec(statement);
    }
  };

  if (sqlite.inTransaction) {
    apply();
    return;
  }

  sqlite.transaction(apply)();
}
