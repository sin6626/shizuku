import { z } from 'zod';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;
export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export const ALLOWED_IMAGE_MIME_TYPE_SET: ReadonlySet<string> = new Set(ALLOWED_IMAGE_MIME_TYPES);

export const DEFAULT_PAGE_LIMIT = 40;
export const MAX_PAGE_LIMIT = 100;
export const MAX_BATCH_SIZE = 100;
export const MAX_SHARP_INPUT_PIXELS = 100_000_000;

export const PUBLIC_CACHE_CONTROL = 'public, max-age=3600';
export const PRIVATE_CACHE_CONTROL = 'private, max-age=1800';
export const PRESIGNED_URL_TTL_SECONDS = 900;
export const PRESIGNED_GET_BUCKET_SECONDS = 1800;
export const PRESIGNED_GET_TTL_SECONDS = 7200;
export const TRASH_RETENTION_DAYS = 30;
export const API_TOKEN_PREFIX = 'shz_';

export const MAX_SEARCH_QUERY_LENGTH = 200;
export const MAX_TAG_LENGTH = 64;
export const MAX_TAGS_PER_MEDIA = 50;
export const MAX_TITLE_LENGTH = 200;
export const MAX_NOTE_LENGTH = 10_000;
export const MAX_OCR_TEXT_LENGTH = 100_000;
export const MAX_AGENT_SUMMARY_LENGTH = 4_000;

export const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;
export const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
export const CURSOR_REGEX = /^[A-Za-z0-9_-]{1,256}$/;

export const HttpUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Must be a valid http(s) URL');

export const MediaUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((value) => {
    if (value.startsWith('/')) {
      return !value.startsWith('//') && !/\s/.test(value);
    }
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Must be a valid http(s) URL or root-relative path');

export const CursorSchema = z
  .string()
  .regex(CURSOR_REGEX, 'Cursor must be a 1-256 character URL-safe token');

export const TagNameSchema = z.string().trim().min(1).max(MAX_TAG_LENGTH);

export const Sha256Schema = z
  .string()
  .trim()
  .regex(SHA256_HEX_REGEX, 'SHA-256 must be a 64-character hex string')
  .transform((value) => value.toLowerCase());

export const SlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(SLUG_REGEX, 'Slug must contain lowercase letters, digits, and single hyphens');

export function integerQuerySchema(min: number, max: number) {
  return z.preprocess(
    (value) => {
      if (typeof value === 'number') {
        return value;
      }
      if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
        return Number(value.trim());
      }
      return value;
    },
    z.number().int().min(min).max(max),
  );
}

export const PageLimitQuerySchema = z.preprocess(
  (value) => (value === undefined ? DEFAULT_PAGE_LIMIT : value),
  integerQuerySchema(1, MAX_PAGE_LIMIT),
);

export const OptionalBooleanQuerySchema = z.preprocess((value) => {
  if (value === undefined || typeof value === 'boolean') {
    return value;
  }
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  return value;
}, z.boolean().optional());

export const OptionalSearchQuerySchema = z
  .string()
  .trim()
  .max(MAX_SEARCH_QUERY_LENGTH)
  .transform((value) => (value.length === 0 ? undefined : value))
  .optional();

export const OptionalTagQuerySchema = z
  .string()
  .trim()
  .max(MAX_TAG_LENGTH)
  .transform((value) => (value.length === 0 ? undefined : value))
  .optional();
