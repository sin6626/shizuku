import { z } from 'zod';

export const ApiErrorCodeSchema = z.enum([
  'BAD_REQUEST',
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'SHA256_MISMATCH',
  'UPLOAD_EXPIRED',
  'RATE_LIMITED',
  'INGEST_URL_NOT_IMPLEMENTED',
  'STORAGE_TEST_FAILED',
  'STORAGE_UNAVAILABLE',
  'INTERNAL_ERROR',
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

export const ApiErrorBodySchema = z
  .object({
    code: ApiErrorCodeSchema,
    message: z.string().min(1),
    details: z.record(z.unknown()).optional(),
  })
  .strict();
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;

export const ApiErrorResponseSchema = z
  .object({
    error: ApiErrorBodySchema,
  })
  .strict();
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

export function createApiErrorResponse(
  code: ApiErrorCode,
  message: string,
  details?: Record<string, unknown>,
): ApiErrorResponse {
  return {
    error: details === undefined ? { code, message } : { code, message, details },
  };
}
