import {
  CreateStorageProfileInputSchema,
  TestStorageProfileInputSchema,
  UpdateStorageProfileInputSchema,
  createApiErrorResponse,
} from '@shizuku/shared';
import { Hono, type Context } from 'hono';

import {
  requireAdminSession,
  type AuthEnv,
  type AuthMiddlewareDeps,
} from '../auth/middleware.js';
import {
  StorageProfileHttpError,
  StorageProfilesService,
  type StorageProfilesServiceDeps,
} from './profiles.js';

export interface StorageProfileRoutesConfig extends StorageProfilesServiceDeps {
  readonly auth: AuthMiddlewareDeps;
  readonly service?: StorageProfilesService;
}

async function parseJsonBody(c: Context): Promise<{ ok: true; data: unknown } | { ok: false }> {
  try {
    const data: unknown = await c.req.json();
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}

export function createStorageProfileRoutes(config: StorageProfileRoutesConfig): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const service = config.service ?? new StorageProfilesService(config);
  const adminOnly = requireAdminSession(config.auth);

  app.use('/api/v1/storage', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.use('/api/v1/storage/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.use('/api/v1/storage', adminOnly);
  app.use('/api/v1/storage/*', adminOnly);

  app.get('/api/v1/storage/profiles', (c) => {
    const result = service.listProfiles();
    return c.json(result, 200);
  });

  app.post('/api/v1/storage/profiles', async (c) => {
    const body = await parseJsonBody(c);
    if (!body.ok) {
      return c.json(createApiErrorResponse('VALIDATION_ERROR', 'Invalid JSON request body'), 400);
    }

    const parsed = CreateStorageProfileInputSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid storage profile payload', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    try {
      const created = await service.createProfile(parsed.data);
      return c.json(created, 201);
    } catch (err) {
      if (err instanceof StorageProfileHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.patch('/api/v1/storage/profiles/:id', async (c) => {
    const body = await parseJsonBody(c);
    if (!body.ok) {
      return c.json(createApiErrorResponse('VALIDATION_ERROR', 'Invalid JSON request body'), 400);
    }

    const parsed = UpdateStorageProfileInputSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid storage profile update payload', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    try {
      const updated = await service.updateProfile(c.req.param('id'), parsed.data);
      return c.json(updated, 200);
    } catch (err) {
      if (err instanceof StorageProfileHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.delete('/api/v1/storage/profiles/:id', async (c) => {
    try {
      const deleted = await service.deleteProfile(c.req.param('id'));
      return c.json(deleted, 200);
    } catch (err) {
      if (err instanceof StorageProfileHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.post('/api/v1/storage/profiles/:id/activate', async (c) => {
    try {
      const result = await service.activateProfile(c.req.param('id'));
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof StorageProfileHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.post('/api/v1/storage/profiles/:id/test', async (c) => {
    try {
      const result = await service.testSavedProfile(c.req.param('id'));
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof StorageProfileHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  app.post('/api/v1/storage/test', async (c) => {
    const body = await parseJsonBody(c);
    if (!body.ok) {
      return c.json(createApiErrorResponse('VALIDATION_ERROR', 'Invalid JSON request body'), 400);
    }

    const parsed = TestStorageProfileInputSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid storage test payload', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    try {
      const result = await service.testDraft(parsed.data);
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof StorageProfileHttpError) {
        return c.json(createApiErrorResponse(err.code, err.message, err.details), err.status);
      }
      throw err;
    }
  });

  return app;
}
