import { z } from 'zod';

import {
  CursorSchema,
  MediaUrlSchema,
  OptionalSearchQuerySchema,
  OptionalTagQuerySchema,
  PageLimitQuerySchema,
  SlugSchema,
  TagNameSchema,
} from './constants.js';
import { AdminMediaDTOSchema, PublicMediaDTOSchema, VisibilitySchema } from './media.js';
import { PublicOwnerDTOSchema } from './owner.js';

export const PublicCollectionDTOSchema = z
  .object({
    id: z.string().min(1),
    slug: SlugSchema,
    name: z.string().min(1).max(120),
    description: z.string().max(500),
    coverThumbUrl: MediaUrlSchema.nullable(),
    publicMediaCount: z.number().int().nonnegative(),
    sortOrder: z.number().int(),
  })
  .strict();
export type PublicCollectionDTO = z.infer<typeof PublicCollectionDTOSchema>;

export const PublicCollectionsResponseSchema = z
  .object({
    items: z.array(PublicCollectionDTOSchema),
    /** Every picture on the public wall, in a collection or not. */
    wallCount: z.number().int().nonnegative(),
    /** Who keeps the wall; in this answer so the top bar never shows a name late. */
    owner: PublicOwnerDTOSchema,
  })
  .strict();
export type PublicCollectionsResponse = z.infer<typeof PublicCollectionsResponseSchema>;

export const PublicWallResponseSchema = z
  .object({
    items: z.array(PublicMediaDTOSchema),
    nextCursor: CursorSchema.nullable(),
    /** Every public picture the query matches, across all pages. */
    total: z.number().int().nonnegative(),
  })
  .strict();
export type PublicWallResponse = z.infer<typeof PublicWallResponseSchema>;

export const PublicCollectionDetailQuerySchema = z
  .object({
    q: OptionalSearchQuerySchema,
    tag: OptionalTagQuerySchema,
    cursor: CursorSchema.optional(),
    limit: PageLimitQuerySchema,
  })
  .strict();
export type PublicCollectionDetailQuery = z.infer<typeof PublicCollectionDetailQuerySchema>;

export const PublicCollectionDetailResponseSchema = z
  .object({
    collection: PublicCollectionDTOSchema,
    items: z.array(PublicMediaDTOSchema),
    nextCursor: CursorSchema.nullable(),
    /** Every public picture the query matches, across all pages. */
    total: z.number().int().nonnegative(),
  })
  .strict();
export type PublicCollectionDetailResponse = z.infer<typeof PublicCollectionDetailResponseSchema>;

export const PublicMediaDetailResponseSchema = z
  .object({
    media: PublicMediaDTOSchema,
    collections: z.array(PublicCollectionDTOSchema),
  })
  .strict();
export type PublicMediaDetailResponse = z.infer<typeof PublicMediaDetailResponseSchema>;

export const AdminCollectionDTOSchema = z
  .object({
    id: z.string().min(1),
    slug: SlugSchema,
    name: z.string().min(1).max(120),
    description: z.string().max(500),
    coverMediaId: z.string().min(1).nullable(),
    coverThumbUrl: MediaUrlSchema.nullable(),
    visibility: VisibilitySchema,
    sortOrder: z.number().int(),
    mediaCount: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type AdminCollectionDTO = z.infer<typeof AdminCollectionDTOSchema>;

export const AdminCollectionsResponseSchema = z
  .object({
    items: z.array(AdminCollectionDTOSchema),
  })
  .strict();
export type AdminCollectionsResponse = z.infer<typeof AdminCollectionsResponseSchema>;

export const AdminMediaDetailResponseSchema = z
  .object({
    media: AdminMediaDTOSchema,
    collections: z.array(AdminCollectionDTOSchema),
  })
  .strict();
export type AdminMediaDetailResponse = z.infer<typeof AdminMediaDetailResponseSchema>;

export const CollectionCreateInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    slug: SlugSchema.optional(),
    description: z.string().max(500).default(''),
    visibility: VisibilitySchema.default('private'),
    sortOrder: z.number().int().default(0),
    coverMediaId: z.string().min(1).nullable().optional(),
  })
  .strict();
export type CollectionCreateInput = z.infer<typeof CollectionCreateInputSchema>;

export const CollectionUpdateInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    slug: SlugSchema.optional(),
    description: z.string().max(500).optional(),
    visibility: VisibilitySchema.optional(),
    sortOrder: z.number().int().optional(),
    coverMediaId: z.string().min(1).nullable().optional(),
  })
  .strict();
export type CollectionUpdateInput = z.infer<typeof CollectionUpdateInputSchema>;

export const TagSummarySchema = z
  .object({
    id: z.string().min(1),
    name: TagNameSchema,
    mediaCount: z.number().int().nonnegative(),
  })
  .strict();
export type TagSummary = z.infer<typeof TagSummarySchema>;

export const TagsListResponseSchema = z
  .object({
    items: z.array(TagSummarySchema),
  })
  .strict();
export type TagsListResponse = z.infer<typeof TagsListResponseSchema>;
