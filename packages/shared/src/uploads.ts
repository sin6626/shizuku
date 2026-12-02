import { z } from 'zod';

import {
  ALLOWED_IMAGE_MIME_TYPES,
  HttpUrlSchema,
  MAX_BATCH_SIZE,
  MAX_NOTE_LENGTH,
  MAX_OCR_TEXT_LENGTH,
  MAX_TAGS_PER_MEDIA,
  MAX_TITLE_LENGTH,
  MAX_UPLOAD_BYTES,
  MediaUrlSchema,
  Sha256Schema,
  TagNameSchema,
} from './constants.js';
import { AdminMediaDTOSchema, OcrStatusSchema, VisibilitySchema } from './media.js';

export const AllowedImageMimeTypeSchema = z.enum(ALLOWED_IMAGE_MIME_TYPES);

export const UploadMetadataFieldsSchema = z.object({
  collectionIds: z.array(z.string().min(1)).max(MAX_BATCH_SIZE).optional(),
  tags: z.array(TagNameSchema).max(MAX_TAGS_PER_MEDIA).optional(),
  visibility: VisibilitySchema.optional(),
  title: z.string().trim().max(MAX_TITLE_LENGTH).nullable().optional(),
  note: z.string().max(MAX_NOTE_LENGTH).nullable().optional(),
  sourceUrl: HttpUrlSchema.nullable().optional(),
  sourceApp: z.string().trim().min(1).max(120).nullable().optional(),
  ocrText: z.string().max(MAX_OCR_TEXT_LENGTH).optional(),
  ocrStatus: OcrStatusSchema.optional(),
});
export type UploadMetadataFields = z.infer<typeof UploadMetadataFieldsSchema>;

export const UploadInitInputSchema = UploadMetadataFieldsSchema.extend({
  sha256: Sha256Schema,
  mimeType: AllowedImageMimeTypeSchema,
  sizeBytes: z.number().int().positive().max(MAX_UPLOAD_BYTES),
}).strict();
export type UploadInitInput = z.infer<typeof UploadInitInputSchema>;

export const UploadInitResponseSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('deduplicated'),
      media: AdminMediaDTOSchema,
    })
    .strict(),
  z
    .object({
      status: z.literal('restored'),
      media: AdminMediaDTOSchema,
    })
    .strict(),
  z
    .object({
      status: z.literal('upload_required'),
      uploadId: z.string().min(1),
      putUrl: MediaUrlSchema,
      expiresAt: z.number().int().positive(),
      requiredHeaders: z
        .object({
          'content-type': AllowedImageMimeTypeSchema,
          'content-length': z.string().regex(/^\d+$/),
        })
        .strict(),
    })
    .strict(),
]);
export type UploadInitResponse = z.infer<typeof UploadInitResponseSchema>;

export const UploadCompleteInputSchema = UploadMetadataFieldsSchema.extend({
  uploadId: z.string().min(1),
}).strict();
export type UploadCompleteInput = z.infer<typeof UploadCompleteInputSchema>;

export const UploadCompleteResponseSchema = z
  .object({
    media: AdminMediaDTOSchema,
  })
  .strict();
export type UploadCompleteResponse = z.infer<typeof UploadCompleteResponseSchema>;
