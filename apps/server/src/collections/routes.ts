import {
  CollectionCreateInputSchema,
  CollectionUpdateInputSchema,
  createApiErrorResponse,
} from '@shizuku/shared';
import { Hono, type Context } from 'hono';

import { requireAuth, type AuthEnv, type AuthMiddlewareDeps } from '../auth/middleware.js';
import type { SqliteClient } from '../db/connection.js';
import type { StorageRouter } from '../storage/registry.js';
import {
  CollectionHttpError,
  createAdminCollection,
  deleteAdminCollection,
  listAdminCollections,
  listAdminTags,
  updateAdminCollection,
} from './service.js';

export interface CollectionRoutesConfig {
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

export function createCollectionRoutes(config: CollectionRoutesConfig): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const now = config.now ?? (() => Date.now());
  const requireRead = requireAuth(config.auth, 'read');
  const requireWrite = requireAuth(config.auth, 'write');

  app.use('/api/v1/collections', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.use('/api/v1/collections/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.use('/api/v1/tags', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.get('/api/v1/collections', requireRead, async (c) => {
    const items = await listAdminCollections(config.sqlite, config.storage);
    return c.json({ items }, 200);
  });

  app.post('/api/v1/collections', requireWrite, async (c) => {
    const body = await parseJsonBody(c);
    if (!body.ok) {
      return c.json(createApiErrorResponse('VALIDATION_ERROR', 'Invalid JSON request body'), 400);
    }

    const parsed = CollectionCreateInputSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid collection payload', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    try {
      const collection = await createAdminCollection(
        config.sqlite,
        config.storage,
        parsed.data,
        now(),
      );
      return c.json({ collection }, 201);
    } catch (err) {
      if (err instanceof CollectionHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.patch('/api/v1/collections/:id', requireWrite, async (c) => {
    const body = await parseJsonBody(c);
    if (!body.ok) {
      return c.json(createApiErrorResponse('VALIDATION_ERROR', 'Invalid JSON request body'), 400);
    }

    const parsed = CollectionUpdateInputSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid collection update payload', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    try {
      const collection = await updateAdminCollection(
        config.sqlite,
        config.storage,
        c.req.param('id'),
        parsed.data,
        now(),
      );
      return c.json({ collection }, 200);
    } catch (err) {
      if (err instanceof CollectionHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.delete('/api/v1/collections/:id', requireWrite, async (c) => {
    try {
      const result = await deleteAdminCollection(config.sqlite, config.storage, c.req.param('id'));
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof CollectionHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.get('/api/v1/tags', requireRead, (c) => {
    const items = listAdminTags(config.sqlite);
    return c.json({ items }, 200);
  });

  return app;
}
