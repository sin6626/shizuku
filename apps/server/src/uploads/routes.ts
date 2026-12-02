import {
  MAX_UPLOAD_BYTES,
  UploadCompleteInputSchema,
  UploadInitInputSchema,
  createApiErrorResponse,
} from '@shizuku/shared';
import { Hono, type Context } from 'hono';

import { requireAuth, type AuthEnv, type AuthMiddlewareDeps } from '../auth/middleware.js';
import { UploadHttpError, UploadService, type UploadServiceDeps } from './service.js';

export interface UploadRoutesConfig extends UploadServiceDeps {
  readonly auth: AuthMiddlewareDeps;
  readonly uploadService?: UploadService;
}

async function parseJsonBody(c: Context): Promise<{ ok: true; data: unknown } | { ok: false }> {
  try {
    const data: unknown = await c.req.json();
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}

export function createUploadRoutes(config: UploadRoutesConfig): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const service = config.uploadService ?? new UploadService(config);
  const requireWrite = requireAuth(config.auth, 'write');

  app.use('/api/v1/uploads/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.post('/api/v1/uploads/init', requireWrite, async (c) => {
    const body = await parseJsonBody(c);
    if (!body.ok) {
      return c.json(createApiErrorResponse('VALIDATION_ERROR', 'Invalid JSON request body'), 400);
    }

    // Prioritize 413 PAYLOAD_TOO_LARGE over generic Zod 400 validation errors.
    if (
      typeof body.data === 'object' &&
      body.data !== null &&
      'sizeBytes' in body.data &&
      typeof (body.data as { readonly sizeBytes?: unknown }).sizeBytes === 'number' &&
      Number.isFinite((body.data as { readonly sizeBytes: number }).sizeBytes) &&
      (body.data as { readonly sizeBytes: number }).sizeBytes > MAX_UPLOAD_BYTES
    ) {
      return c.json(
        createApiErrorResponse(
          'PAYLOAD_TOO_LARGE',
          `Upload size exceeds maximum limit of ${MAX_UPLOAD_BYTES} bytes`,
        ),
        413,
      );
    }

    const parsed = UploadInitInputSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid upload init payload', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    try {
      const result = await service.initUpload(parsed.data);
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof UploadHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.post('/api/v1/uploads/complete', requireWrite, async (c) => {
    const body = await parseJsonBody(c);
    if (!body.ok) {
      return c.json(createApiErrorResponse('VALIDATION_ERROR', 'Invalid JSON request body'), 400);
    }

    const parsed = UploadCompleteInputSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid upload complete payload', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    try {
      const result = await service.completeUpload(parsed.data);
      return c.json(result, 201);
    } catch (err) {
      if (err instanceof UploadHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  // V2 placeholder route for remote post URL ingestion.
  app.post('/api/v1/ingest/url', requireWrite, (c) =>
    c.json(
      createApiErrorResponse(
        'INGEST_URL_NOT_IMPLEMENTED',
        'Remote URL ingestion is reserved for V2',
      ),
      501,
    ),
  );

  return app;
}
