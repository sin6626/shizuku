import {
  MediaBatchRequestSchema,
  MediaListQuerySchema,
  MediaOcrUpdateInputSchema,
  MediaUpdateInputSchema,
  createApiErrorResponse,
} from '@shizuku/shared';
import { Hono, type Context } from 'hono';

import { requireAuth, type AuthEnv, type AuthMiddlewareDeps } from '../auth/middleware.js';
import type { SqliteClient } from '../db/connection.js';
import { InvalidCursorError } from '../db/search.js';
import type { StorageRouter } from '../storage/registry.js';
import {
  MediaHttpError,
  deleteAdminMedia,
  executeAdminMediaBatch,
  getAdminMediaCounts,
  getAdminMediaDetail,
  listAdminMedia,
  restoreAdminMedia,
  updateAdminMedia,
  updateAdminMediaOcr,
} from './service.js';

export interface MediaRoutesConfig {
  readonly sqlite: SqliteClient;
  readonly storage: StorageRouter;
  readonly auth: AuthMiddlewareDeps;
  readonly now?: () => number;
}

async function parseJsonBody(c: Context): Promise<{ ok: true; data: unknown } | { ok: false }> {
  try {
    const data: unknown = await c.req.json();
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}

export function createMediaRoutes(config: MediaRoutesConfig): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const now = config.now ?? (() => Date.now());
  const requireRead = requireAuth(config.auth, 'read');
  const requireWrite = requireAuth(config.auth, 'write');

  app.use('/api/v1/media', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.use('/api/v1/media/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.get('/api/v1/media', requireRead, async (c) => {
    const parsed = MediaListQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid media query parameters', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    try {
      const result = await listAdminMedia(config.sqlite, config.storage, parsed.data);
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof InvalidCursorError) {
        return c.json(createApiErrorResponse('VALIDATION_ERROR', err.message), 400);
      }
      throw err;
    }
  });

  app.get('/api/v1/media/counts', requireRead, (c) => {
    const counts = getAdminMediaCounts(config.sqlite);
    return c.json(counts, 200);
  });

  app.post('/api/v1/media/batch', requireWrite, async (c) => {
    const body = await parseJsonBody(c);
    if (!body.ok) {
      return c.json(createApiErrorResponse('VALIDATION_ERROR', 'Invalid JSON request body'), 400);
    }

    const parsed = MediaBatchRequestSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid media batch payload', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    try {
      const result = await executeAdminMediaBatch(
        config.sqlite,
        config.storage,
        parsed.data,
        now(),
      );
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof MediaHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.get('/api/v1/media/:id', requireRead, async (c) => {
    try {
      const result = await getAdminMediaDetail(config.sqlite, config.storage, c.req.param('id'));
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof MediaHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.patch('/api/v1/media/:id', requireWrite, async (c) => {
    const body = await parseJsonBody(c);
    if (!body.ok) {
      return c.json(createApiErrorResponse('VALIDATION_ERROR', 'Invalid JSON request body'), 400);
    }

    const parsed = MediaUpdateInputSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid media update payload', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    try {
      const result = await updateAdminMedia(
        config.sqlite,
        config.storage,
        c.req.param('id'),
        parsed.data,
        now(),
      );
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof MediaHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.patch('/api/v1/media/:id/ocr', requireWrite, async (c) => {
    const body = await parseJsonBody(c);
    if (!body.ok) {
      return c.json(createApiErrorResponse('VALIDATION_ERROR', 'Invalid JSON request body'), 400);
    }

    const parsed = MediaOcrUpdateInputSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid OCR update payload', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    try {
      const media = await updateAdminMediaOcr(
        config.sqlite,
        config.storage,
        c.req.param('id'),
        parsed.data,
        now(),
      );
      return c.json({ media }, 200);
    } catch (err) {
      if (err instanceof MediaHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.post('/api/v1/media/:id/restore', requireWrite, async (c) => {
    try {
      const media = await restoreAdminMedia(
        config.sqlite,
        config.storage,
        c.req.param('id'),
        now(),
      );
      return c.json({ media }, 200);
    } catch (err) {
      if (err instanceof MediaHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.delete('/api/v1/media/:id', requireWrite, async (c) => {
    const permanent = c.req.query('permanent') === 'true';
    try {
      const result = await deleteAdminMedia(config.sqlite, config.storage, c.req.param('id'), {
        permanent,
        nowMs: now(),
      });
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof MediaHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  return app;
}
