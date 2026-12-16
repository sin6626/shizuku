import { access } from 'node:fs/promises';

import {
  HealthResponseSchema,
  PublicCollectionDetailQuerySchema,
  PublicCollectionsResponseSchema,
  PublicWallQuerySchema,
  SlugSchema,
  createApiErrorResponse,
} from '@shizuku/shared';
import { Hono } from 'hono';

import type { SqliteClient } from '../db/connection.js';
import { InvalidCursorError } from '../db/search.js';
import { getPublicOwner } from '../owner/service.js';
import { LocalS3MockAdapter } from '../storage/local-mock.js';
import { LockedStorageAdapter, type StorageRouter } from '../storage/registry.js';
import type { StorageAdapter } from '../storage/types.js';
import {
  getPublicCollectionDetail,
  getPublicMediaDetail,
  listPublicCollections,
  countPublicWall,
  listPublicWall,
} from './service.js';

export interface PublicRoutesConfig {
  readonly sqlite: SqliteClient;
  readonly storage: StorageRouter;
  readonly version?: string;
  readonly checkStorage?: () => Promise<boolean> | boolean;
}

function checkSqliteHealth(sqlite: SqliteClient): boolean {
  try {
    const ping = sqlite.prepare<[], { readonly ok: number }>('SELECT 1 AS ok').get();
    if (ping?.ok !== 1) {
      return false;
    }

    const dbList = sqlite
      .prepare<[], { readonly name: string; readonly file: string }>('PRAGMA database_list')
      .all();
    const mainDb = dbList.find((entry) => entry.name === 'main');
    if (mainDb && mainDb.file.length > 0) {
      const mode = sqlite.pragma('journal_mode', { simple: true });
      if (typeof mode !== 'string' || mode.toLowerCase() !== 'wal') {
        return false;
      }
    }

    return true;
  } catch {
    return false;
  }
}

async function checkDefaultStorageHealth(storage: StorageRouter): Promise<boolean> {
  let activeAdapter: StorageAdapter;
  try {
    activeAdapter = storage.active().adapter;
  } catch {
    return false;
  }
  if (activeAdapter instanceof LockedStorageAdapter) {
    return false;
  }
  if (activeAdapter instanceof LocalS3MockAdapter) {
    try {
      await access(activeAdapter.rootDir);
      return true;
    } catch {
      return false;
    }
  }
  return true;
}

export function createPublicRoutes(config: PublicRoutesConfig): Hono {
  const app = new Hono();
  const version = config.version ?? '0.1.0';

  app.use('/api/health', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.use('/api/v1/public/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.get('/api/health', async (c) => {
    const dbOk = checkSqliteHealth(config.sqlite);
    let storageOk = false;
    try {
      storageOk = config.checkStorage
        ? await config.checkStorage()
        : await checkDefaultStorageHealth(config.storage);
    } catch {
      storageOk = false;
    }

    const ok = dbOk && storageOk;
    const payload = HealthResponseSchema.parse({
      ok,
      db: dbOk ? 'ok' : 'error',
      storage: storageOk ? 'ok' : 'error',
      version,
    });
    return c.json(payload, ok ? 200 : 503);
  });

  app.get('/api/v1/public/collections', (c) => {
    const items = listPublicCollections(config.sqlite, config.storage);
    return c.json(
      PublicCollectionsResponseSchema.parse({
        items,
        wallCount: countPublicWall(config.sqlite),
        owner: getPublicOwner(config.sqlite, config.storage),
      }),
      200,
    );
  });

  app.get('/api/v1/public/wall', (c) => {
    const parsed = PublicWallQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid public wall query parameters', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    try {
      const result = listPublicWall(config.sqlite, config.storage, parsed.data);
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof InvalidCursorError) {
        return c.json(createApiErrorResponse('VALIDATION_ERROR', err.message), 400);
      }
      throw err;
    }
  });

  app.get('/api/v1/public/collections/:slug', (c) => {
    const slugParsed = SlugSchema.safeParse(c.req.param('slug'));
    if (!slugParsed.success) {
      return c.json(createApiErrorResponse('NOT_FOUND', 'Collection not found'), 404);
    }

    const queryParsed = PublicCollectionDetailQuerySchema.safeParse(c.req.query());
    if (!queryParsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid collection query parameters', {
          issues: queryParsed.error.issues,
        }),
        400,
      );
    }

    try {
      const detail = getPublicCollectionDetail(
        config.sqlite,
        config.storage,
        slugParsed.data,
        queryParsed.data,
      );
      if (detail === null) {
        return c.json(createApiErrorResponse('NOT_FOUND', 'Collection not found'), 404);
      }
      return c.json(detail, 200);
    } catch (err) {
      if (err instanceof InvalidCursorError) {
        return c.json(createApiErrorResponse('VALIDATION_ERROR', err.message), 400);
      }
      throw err;
    }
  });

  app.get('/api/v1/public/media/:id', (c) => {
    const detail = getPublicMediaDetail(config.sqlite, config.storage, c.req.param('id'));
    if (detail === null) {
      return c.json(createApiErrorResponse('NOT_FOUND', 'Media not found'), 404);
    }
    return c.json(detail, 200);
  });

  return app;
}
