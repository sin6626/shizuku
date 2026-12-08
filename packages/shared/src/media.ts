import { z } from 'zod';

import {
  CursorSchema,
  HEX_COLOR_REGEX,
  HttpUrlSchema,
  integerQuerySchema,
  MAX_AGENT_SUMMARY_LENGTH,
  MAX_BATCH_SIZE,
  MAX_NOTE_LENGTH,
  MAX_OCR_TEXT_LENGTH,
  MAX_TAGS_PER_MEDIA,
  MAX_TITLE_LENGTH,
  MediaUrlSchema,
  OptionalBooleanQuerySchema,
  OptionalSearchQuerySchema,
  OptionalTagQuerySchema,
  PageLimitQuerySchema,
  Sha256Schema,
  TagNameSchema,
} from './constants.js';

export const MediaTypeSchema = z.enum(['image', 'gif', 'video']);
export type MediaType = z.infer<typeof MediaTypeSchema>;

export const VisibilitySchema = z.enum(['private', 'public']);
export type Visibility = z.infer<typeof VisibilitySchema>;

export const OcrStatusSchema = z.enum(['done', 'pending', 'skipped']);
export type OcrStatus = z.infer<typeof OcrStatusSchema>;

export const IngestSourceSchema = z.enum(['upload', 'url']);
export type IngestSource = z.infer<typeof IngestSourceSchema>;

export const TrashFilterSchema = z.enum(['exclude', 'only', 'include']);
export type TrashFilter = z.infer<typeof TrashFilterSchema>;

export const PRIVATE_MEDIA_FORBIDDEN_KEYS = [
  'note',
  'ocrText',
  'ocr_text',
  'ocrStatus',
  'ocr_status',
  'agentSummary',
  'agent_summary',
  'originalKey',
  'original_key',
  'originalUrl',
  'original_url',
  'visibility',
  'deletedAt',
  'deleted_at',
  'publicSynced',
  'public_synced',
  'extMetadata',
  'ext_metadata',
  'sha256',
  'sourceApp',
  'source_app',
  'ingestSource',
  'ingest_source',
  'updatedAt',
  'updated_at',
  'storageProfileId',
  'storage_profile_id',
] as const;

export const PublicMediaDTOSchema = z
  .object({
    id: z.string().min(1),
    mediaType: MediaTypeSchema,
    mimeType: z.string().min(1),
    sizeBytes: z.number().int().nonnegative(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    durationMs: z.number().int().nonnegative().nullable(),
    thumbUrl: MediaUrlSchema,
    displayUrl: MediaUrlSchema,
    thumbhash: z.string().min(1),
    dominantColor: z.string().regex(HEX_COLOR_REGEX).nullable(),
    title: z.string().nullable(),
    sourceUrl: HttpUrlSchema.nullable(),
    tags: z.array(TagNameSchema),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type PublicMediaDTO = z.infer<typeof PublicMediaDTOSchema>;

export type PublicMediaProjectionInput = {
  readonly id: string;
  readonly mediaType: MediaType;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly width: number;
  readonly height: number;
  readonly durationMs: number | null;
  readonly thumbUrl: string;
  readonly displayUrl: string;
  readonly thumbhash: string;
  readonly dominantColor: string | null;
  readonly title: string | null;
  readonly sourceUrl: string | null;
  readonly tags: readonly string[];
  readonly createdAt: number;
};

/**
 * Projects any internal/admin media record onto a strictly validated PublicMediaDTO,
 * physically stripping private fields (note, ocrText, agentSummary, originalKey, etc.).
 */
export function toPublicMediaDTO(input: PublicMediaProjectionInput): PublicMediaDTO {
  return PublicMediaDTOSchema.parse({
    id: input.id,
    mediaType: input.mediaType,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    width: input.width,
    height: input.height,
    durationMs: input.durationMs,
    thumbUrl: input.thumbUrl,
    displayUrl: input.displayUrl,
    thumbhash: input.thumbhash,
    dominantColor: input.dominantColor,
    title: input.title,
    sourceUrl: input.sourceUrl,
    tags: [...input.tags],
    createdAt: input.createdAt,
  });
}

export const AdminMediaDTOSchema = z
  .object({
    id: z.string().min(1),
    sha256: Sha256Schema,
    mediaType: MediaTypeSchema,
    mimeType: z.string().min(1),
    sizeBytes: z.number().int().nonnegative(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    durationMs: z.number().int().nonnegative().nullable(),
    thumbUrl: MediaUrlSchema,
    displayUrl: MediaUrlSchema,
    originalUrl: MediaUrlSchema.nullable().optional(),
    thumbhash: z.string().min(1),
    dominantColor: z.string().regex(HEX_COLOR_REGEX).nullable(),
    title: z.string().nullable(),
    note: z.string().nullable(),
    sourceUrl: HttpUrlSchema.nullable(),
    sourceApp: z.string().nullable(),
    ingestSource: IngestSourceSchema,
    ocrText: z.string(),
    ocrStatus: OcrStatusSchema,
    agentSummary: z.string(),
    extMetadata: z.record(z.unknown()),
    visibility: VisibilitySchema,
    publicSynced: z.boolean(),
    tags: z.array(TagNameSchema),
    collectionIds: z.array(z.string().min(1)),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    deletedAt: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type AdminMediaDTO = z.infer<typeof AdminMediaDTOSchema>;

export const PublicWallQuerySchema = z
  .object({
    q: OptionalSearchQuerySchema,
    tag: OptionalTagQuerySchema,
    cursor: CursorSchema.optional(),
    limit: PageLimitQuerySchema,
  })
  .strict();
export type PublicWallQuery = z.infer<typeof PublicWallQuerySchema>;

const OptionalEpochMsQuerySchema = z.preprocess(
  (value) => (value === undefined ? undefined : value),
  integerQuerySchema(0, Number.MAX_SAFE_INTEGER).optional(),
);

export const MediaListQuerySchema = z
  .object({
    q: OptionalSearchQuerySchema,
    collection: z.string().trim().min(1).max(120).optional(),
    tag: OptionalTagQuerySchema,
    mediaType: MediaTypeSchema.optional(),
    visibility: VisibilitySchema.optional(),
    sourceApp: z.string().trim().min(1).max(120).optional(),
    from: OptionalEpochMsQuerySchema,
    to: OptionalEpochMsQuerySchema,
    unorganized: OptionalBooleanQuerySchema,
    trash: TrashFilterSchema.default('exclude'),
    cursor: CursorSchema.optional(),
    limit: PageLimitQuerySchema,
  })
  .strict()
  .refine(
    (query) => query.from === undefined || query.to === undefined || query.from <= query.to,
    {
      message: '`from` must be less than or equal to `to`',
      path: ['from'],
    },
  );
export type MediaListQuery = z.infer<typeof MediaListQuerySchema>;

export const MediaListResponseSchema = z
  .object({
    items: z.array(AdminMediaDTOSchema),
    nextCursor: CursorSchema.nullable(),
    total: z.number().int().nonnegative().optional(),
  })
  .strict();
export type MediaListResponse = z.infer<typeof MediaListResponseSchema>;

export const MediaCountsResponseSchema = z
  .object({
    all: z.number().int().nonnegative(),
    unorganized: z.number().int().nonnegative(),
    trash: z.number().int().nonnegative(),
  })
  .strict();
export type MediaCountsResponse = z.infer<typeof MediaCountsResponseSchema>;

export const MediaUpdateInputSchema = z
  .object({
    title: z.string().trim().max(MAX_TITLE_LENGTH).nullable().optional(),
    note: z.string().max(MAX_NOTE_LENGTH).nullable().optional(),
    sourceUrl: HttpUrlSchema.nullable().optional(),
    tags: z.array(TagNameSchema).max(MAX_TAGS_PER_MEDIA).optional(),
    ocrText: z.string().max(MAX_OCR_TEXT_LENGTH).optional(),
    ocrStatus: OcrStatusSchema.optional(),
    agentSummary: z.string().max(MAX_AGENT_SUMMARY_LENGTH).optional(),
    extMetadata: z.record(z.unknown()).optional(),
    visibility: VisibilitySchema.optional(),
    collectionIds: z.array(z.string().min(1)).max(MAX_BATCH_SIZE).optional(),
  })
  .strict();
export type MediaUpdateInput = z.infer<typeof MediaUpdateInputSchema>;

export const MediaOcrUpdateInputSchema = z
  .object({
    ocrText: z.string().max(MAX_OCR_TEXT_LENGTH),
    ocrStatus: OcrStatusSchema,
  })
  .strict();
export type MediaOcrUpdateInput = z.infer<typeof MediaOcrUpdateInputSchema>;

const BatchMediaIdsSchema = z.array(z.string().min(1)).min(1).max(MAX_BATCH_SIZE);
const BatchCollectionIdsSchema = z.array(z.string().min(1)).min(1).max(MAX_BATCH_SIZE);
const BatchTagsSchema = z.array(TagNameSchema).min(1).max(MAX_TAGS_PER_MEDIA);

export const MediaBatchRequestSchema = z.discriminatedUnion('action', [
  z
    .object({
      ids: BatchMediaIdsSchema,
      action: z.literal('add_collections'),
      payload: z.object({ collectionIds: BatchCollectionIdsSchema }).strict(),
    })
    .strict(),
  z
    .object({
      ids: BatchMediaIdsSchema,
      action: z.literal('remove_collections'),
      payload: z.object({ collectionIds: BatchCollectionIdsSchema }).strict(),
    })
    .strict(),
  z
    .object({
      ids: BatchMediaIdsSchema,
      action: z.literal('add_tags'),
      payload: z.object({ tags: BatchTagsSchema }).strict(),
    })
    .strict(),
  z
    .object({
      ids: BatchMediaIdsSchema,
      action: z.literal('remove_tags'),
      payload: z.object({ tags: BatchTagsSchema }).strict(),
    })
    .strict(),
  z
    .object({
      ids: BatchMediaIdsSchema,
      action: z.literal('set_visibility'),
      payload: z.object({ visibility: VisibilitySchema }).strict(),
    })
    .strict(),
  z
    .object({
      ids: BatchMediaIdsSchema,
      action: z.literal('trash'),
    })
    .strict(),
  z
    .object({
      ids: BatchMediaIdsSchema,
      action: z.literal('restore'),
    })
    .strict(),
  z
    .object({
      ids: BatchMediaIdsSchema,
      action: z.literal('purge'),
    })
    .strict(),
]);
export type MediaBatchRequest = z.infer<typeof MediaBatchRequestSchema>;

export const MediaBatchResponseSchema = z
  .object({
    affectedCount: z.number().int().nonnegative(),
  })
  .strict();
export type MediaBatchResponse = z.infer<typeof MediaBatchResponseSchema>;
