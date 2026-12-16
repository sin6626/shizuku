import { OwnerUpdateInputSchema, createApiErrorResponse } from '@shizuku/shared';
import { Hono } from 'hono';

import { requireAdminSession, type AuthEnv, type AuthMiddlewareDeps } from '../auth/middleware.js';
import type { SqliteClient } from '../db/connection.js';
import type { StorageRouter } from '../storage/registry.js';
import { getAdminOwner, setOwnerCustomName } from './service.js';

export interface OwnerRoutesConfig {
  readonly sqlite: SqliteClient;
  readonly storage: StorageRouter;
  readonly auth: AuthMiddlewareDeps;
  readonly now?: () => number;
}

/** `GET/PATCH /api/v1/owner`: the name and face on the public top bar. Admin session only. */
export function createOwnerRoutes(config: OwnerRoutesConfig): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const now = config.now ?? (() => Date.now());

  app.use('/api/v1/owner', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.use('/api/v1/owner', requireAdminSession(config.auth));

  app.get('/api/v1/owner', (c) => c.json(getAdminOwner(config.sqlite, config.storage), 200));

  app.patch('/api/v1/owner', async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const parsed = OwnerUpdateInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid owner payload', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }
    setOwnerCustomName(config.sqlite, parsed.data.customName, now());
    return c.json(getAdminOwner(config.sqlite, config.storage), 200);
  });

  return app;
}
