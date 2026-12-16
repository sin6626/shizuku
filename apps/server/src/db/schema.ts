import type {
  IngestSource,
  MediaType,
  OcrStatus,
  StorageProvider,
  Visibility,
} from '@shizuku/shared';
import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';

export const storageProfiles = sqliteTable(
  'storage_profiles',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    provider: text('provider').$type<StorageProvider>().notNull().default('s3'),
    endpoint: text('endpoint').notNull(),
    region: text('region').notNull().default('auto'),
    forcePathStyle: integer('force_path_style').notNull().default(1),
    accessKeyId: text('access_key_id').notNull(),
    secretCiphertext: text('secret_ciphertext').notNull(),
    privateBucket: text('private_bucket').notNull(),
    publicBucket: text('public_bucket').notNull(),
    publicBaseUrl: text('public_base_url').notNull(),
    isActive: integer('is_active').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_storage_profiles_active')
      .on(table.isActive)
      .where(sql`${table.isActive} = 1`),
    uniqueIndex('idx_storage_profiles_name').on(table.name),
  ],
);

export const media = sqliteTable(
  'media',
  {
    id: text('id').primaryKey(),
    sha256: text('sha256').notNull().unique(),
    mediaType: text('media_type').$type<MediaType>().notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    durationMs: integer('duration_ms'),
    originalKey: text('original_key').notNull(),
    displayKey: text('display_key').notNull(),
    thumbKey: text('thumb_key').notNull(),
    posterKey: text('poster_key'),
    publicSynced: integer('public_synced').notNull().default(0),
    thumbhash: text('thumbhash').notNull(),
    dominantColor: text('dominant_color'),
    title: text('title'),
    note: text('note'),
    sourceUrl: text('source_url'),
    sourceApp: text('source_app'),
    ingestSource: text('ingest_source').$type<IngestSource>().notNull().default('upload'),
    ocrText: text('ocr_text').notNull().default(''),
    ocrStatus: text('ocr_status').$type<OcrStatus>().notNull().default('pending'),
    agentSummary: text('agent_summary').notNull().default(''),
    extMetadata: text('ext_metadata').notNull().default('{}'),
    visibility: text('visibility').$type<Visibility>().notNull().default('private'),
    storageProfileId: text('storage_profile_id').references(
      (): AnySQLiteColumn => storageProfiles.id,
    ),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    index('idx_media_list').on(table.deletedAt, table.visibility, table.createdAt, table.id),
    index('idx_media_storage_profile')
      .on(table.storageProfileId)
      .where(sql`${table.storageProfileId} IS NOT NULL`),
  ],
);

export const collections = sqliteTable(
  'collections',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    coverMediaId: text('cover_media_id').references((): AnySQLiteColumn => media.id, {
      onDelete: 'set null',
    }),
    visibility: text('visibility').$type<Visibility>().notNull().default('private'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_collections_public').on(table.visibility, table.sortOrder, table.createdAt),
  ],
);

export const collectionMedia = sqliteTable(
  'collection_media',
  {
    collectionId: text('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    mediaId: text('media_id')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    addedAt: integer('added_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.collectionId, table.mediaId] }),
    index('idx_collection_media_media').on(table.mediaId, table.collectionId),
  ],
);

export const tags = sqliteTable('tags', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  createdAt: integer('created_at').notNull(),
});

export const mediaTags = sqliteTable(
  'media_tags',
  {
    mediaId: text('media_id')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.mediaId, table.tagId] }),
    index('idx_media_tags_tag').on(table.tagId, table.mediaId),
  ],
);

export const apiTokens = sqliteTable('api_tokens', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  tokenPrefix: text('token_prefix').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  scopes: text('scopes').notNull(),
  lastUsedAt: integer('last_used_at'),
  createdAt: integer('created_at').notNull(),
  revokedAt: integer('revoked_at'),
});

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_sessions_expires').on(table.expiresAt)],
);

export const uploads = sqliteTable(
  'uploads',
  {
    id: text('id').primaryKey(),
    sha256: text('sha256').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    mimeType: text('mime_type').notNull(),
    metaJson: text('meta_json').notNull().default('{}'),
    storageProfileId: text('storage_profile_id').references(
      (): AnySQLiteColumn => storageProfiles.id,
    ),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [
    index('idx_uploads_expires').on(table.expiresAt),
    index('idx_uploads_storage_profile')
      .on(table.storageProfileId)
      .where(sql`${table.storageProfileId} IS NOT NULL`),
  ],
);

/** Singleton (id = 1): who keeps the wall. */
export const siteOwner = sqliteTable('site_owner', {
  id: integer('id').primaryKey(),
  loginName: text('login_name'),
  customName: text('custom_name'),
  avatarKey: text('avatar_key'),
  avatarProvider: text('avatar_provider'),
  updatedAt: integer('updated_at'),
});

export const schema = {
  storageProfiles,
  media,
  collections,
  collectionMedia,
  tags,
  mediaTags,
  apiTokens,
  sessions,
  uploads,
  siteOwner,
};

export type StorageProfileSelectRow = typeof storageProfiles.$inferSelect;
export type StorageProfileInsertRow = typeof storageProfiles.$inferInsert;
export type MediaSelectRow = typeof media.$inferSelect;
export type MediaInsertRow = typeof media.$inferInsert;
export type CollectionSelectRow = typeof collections.$inferSelect;
export type CollectionInsertRow = typeof collections.$inferInsert;
export type TagSelectRow = typeof tags.$inferSelect;
export type ApiTokenSelectRow = typeof apiTokens.$inferSelect;
export type SessionSelectRow = typeof sessions.$inferSelect;
export type UploadSelectRow = typeof uploads.$inferSelect;
export type UploadInsertRow = typeof uploads.$inferInsert;
