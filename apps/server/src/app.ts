import { createApiErrorResponse } from '@shizuku/shared';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import type { AuthMiddlewareDeps } from './auth/middleware.js';
import { configuredOAuthProviders, createOAuthRoutes, type FetchLike } from './auth/oauth.js';
import type { LoginRateLimiter } from './auth/rate-limit.js';
import { createAuthRoutes, createTokenRoutes } from './auth/routes.js';
import { createCollectionRoutes } from './collections/routes.js';
import type { OAuthConfig } from './config.js';
import type { SqliteClient } from './db/connection.js';
import { createMediaRoutes } from './media/routes.js';
import { createOwnerRoutes } from './owner/routes.js';
import type { SerialTaskQueue } from './media/serial-queue.js';
import { createPublicRoutes } from './public/routes.js';
import { LocalS3MockAdapter } from './storage/local-mock.js';
import type { ProbeHttpRequestFn } from './storage/probe.js';
import { createStorageProfileRoutes } from './storage/profile-routes.js';
import {
  StorageProfileUnavailableError,
  StorageRegistry,
  createGuardedProfileAdapter,
} from './storage/registry.js';
import { buildStorageSecretKeys } from './storage/secret-box.js';
import type { StorageAdapter } from './storage/types.js';
import { createUploadRoutes } from './uploads/routes.js';
import { createWebRoutes } from './web/routes.js';

export const API_BODY_LIMIT_BYTES = 1024 * 1024; // 1 MiB cap for JSON /api/* endpoints

export type ErrorLogger = Pick<Console, 'error'>;

export interface CreateAppConfig {
  readonly sqlite: SqliteClient;
  readonly storage: StorageAdapter;
  readonly storageRegistry?: StorageRegistry;
  readonly storageProfiles?: {
    readonly allowPrivateEndpoints?: boolean;
    readonly encryptionKey?: string;
    readonly probeHttpRequest?: ProbeHttpRequestFn;
  };
  readonly adminPasswordHash: string;
  readonly sessionSecret: string;
  readonly sessionTtlDays?: number;
  readonly secureCookie?: boolean;
  readonly trustProxy?: boolean;
  readonly siteTitle?: string;
  readonly siteDescription?: string;
  readonly siteBaseUrl: string;
  readonly webDistDir?: string;
  readonly version?: string;
  readonly mountMockS3?: boolean;
  readonly uploadQueue?: SerialTaskQueue;
  readonly rateLimiter?: LoginRateLimiter;
  /** GitHub / Google sign-in; omitted means password only. */
  readonly oauth?: OAuthConfig;
  /** Outbound requests to OAuth providers; tests inject a fake. */
  readonly fetchImpl?: FetchLike;
  readonly now?: () => number;
  readonly checkStorage?: () => Promise<boolean> | boolean;
  readonly logger?: ErrorLogger;
}

const DEFAULT_SITE_TITLE = 'Shizuku';
const DEFAULT_SITE_DESCRIPTION = 'Curated personal image library and gallery';
const MAX_LOGGED_ERROR_LENGTH = 500;

export function sanitizeErrorMessage(raw: string): string {
  const redacted = raw
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\bshz_[A-Za-z0-9_-]+\b/g, '[REDACTED_TOKEN]')
    .replace(/\bscrypt:[a-f0-9]+:[a-f0-9]+\b/gi, '[REDACTED_HASH]')
    .replace(/[\r\n]+/g, ' ')
    .trim();

  if (redacted.length > MAX_LOGGED_ERROR_LENGTH) {
    return `${redacted.slice(0, MAX_LOGGED_ERROR_LENGTH)}…`;
  }
  return redacted;
}

/**
 * Assembles the full Shizuku Hono application:
 * optional local mock S3 routes, health/public read-only APIs, auth/token APIs,
 * upload/ingest APIs, private media/collection/tag APIs, static assets, dynamic OG HTML,
 * 4 private SPA route shells, and strict HTTP 404 fallback.
 */
export function createApp(config: CreateAppConfig): Hono {
  const app = new Hono();
  const now = config.now ?? (() => Date.now());
  const siteTitle = config.siteTitle ?? DEFAULT_SITE_TITLE;
  const siteDescription = config.siteDescription ?? DEFAULT_SITE_DESCRIPTION;
  const logger: ErrorLogger = config.logger ?? console;

  const authDeps: AuthMiddlewareDeps = {
    sqlite: config.sqlite,
    sessionSecret: config.sessionSecret,
    now,
  };

  const allowPrivateEndpoints = config.storageProfiles?.allowPrivateEndpoints ?? false;
  const secretKeys = buildStorageSecretKeys({
    sessionSecret: config.sessionSecret,
    storageEncryptionKey: config.storageProfiles?.encryptionKey,
  });
  const storageRegistry =
    config.storageRegistry ??
    new StorageRegistry({
      sqlite: config.sqlite,
      envAdapter: config.storage,
      secretKeys,
      createAdapter: (profile) =>
        createGuardedProfileAdapter(profile, { allowPrivate: allowPrivateEndpoints }),
    });

  app.onError((err, c) => {
    const reqPath = c.req.path;
    const errorName = err instanceof Error ? err.name : 'UnknownError';
    const rawMessage = err instanceof Error ? err.message : String(err);
    const safeMessage = sanitizeErrorMessage(rawMessage);
    // Log sanitized method, path (without query/headers/body), and error summary only.
    logger.error(
      `[shizuku] Unhandled error on ${c.req.method} ${reqPath}: ${errorName}: ${safeMessage}`,
    );

    if (err instanceof StorageProfileUnavailableError) {
      if (reqPath.startsWith('/api/') || reqPath === '/api' || reqPath.startsWith('/_mock-s3/')) {
        return c.json(
          createApiErrorResponse('STORAGE_UNAVAILABLE', 'Storage profile is currently unavailable'),
          503,
        );
      }
      c.header('Content-Type', 'text/plain; charset=utf-8');
      c.header('Cache-Control', 'no-store');
      return c.body('Service Unavailable', 503);
    }

    if (reqPath.startsWith('/api/') || reqPath === '/api' || reqPath.startsWith('/_mock-s3/')) {
      return c.json(createApiErrorResponse('INTERNAL_ERROR', 'Internal server error'), 500);
    }
    c.header('Content-Type', 'text/plain; charset=utf-8');
    c.header('Cache-Control', 'no-store');
    return c.body('Internal Server Error', 500);
  });

  // 1. Local Mock S3 routes (mounted when LocalS3MockAdapter is active; keeps its own 25MB limit)
  const envStorageAdapter = storageRegistry.forProfile(null);
  const shouldMountMockS3 = config.mountMockS3 ?? envStorageAdapter instanceof LocalS3MockAdapter;
  if (shouldMountMockS3 && envStorageAdapter instanceof LocalS3MockAdapter) {
    app.route('/', envStorageAdapter.createRoutes());
  }

  // Enforce 1MB request body limit across all /api/* endpoints without affecting /_mock-s3 uploads.
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: API_BODY_LIMIT_BYTES,
      onError: (c) =>
        c.json(
          createApiErrorResponse(
            'PAYLOAD_TOO_LARGE',
            `Request body exceeds maximum size of ${API_BODY_LIMIT_BYTES} bytes`,
          ),
          413,
        ),
    }),
  );

  // 2. Health check & public read-only / search-isolated APIs
  app.route(
    '/',
    createPublicRoutes({
      sqlite: config.sqlite,
      storage: storageRegistry,
      version: config.version,
      checkStorage: config.checkStorage,
    }),
  );

  // 3. Admin Web Session & revocable API Token management
  app.route(
    '/',
    createAuthRoutes({
      sqlite: config.sqlite,
      adminPasswordHash: config.adminPasswordHash,
      sessionSecret: config.sessionSecret,
      sessionTtlDays: config.sessionTtlDays,
      secureCookie: config.secureCookie,
      trustProxy: config.trustProxy,
      rateLimiter: config.rateLimiter,
      now,
      oauthProviders: config.oauth ? configuredOAuthProviders(config.oauth) : [],
    }),
  );
  if (config.oauth) {
    app.route(
      '/',
      createOAuthRoutes({
        sqlite: config.sqlite,
        storage: storageRegistry,
        oauth: config.oauth,
        sessionSecret: config.sessionSecret,
        sessionTtlDays: config.sessionTtlDays,
        secureCookie: config.secureCookie,
        fetchImpl: config.fetchImpl,
        now,
        logger,
      }),
    );
  }
  app.route(
    '/',
    createTokenRoutes({
      sqlite: config.sqlite,
      sessionSecret: config.sessionSecret,
      now,
    }),
  );
  app.route(
    '/',
    createStorageProfileRoutes({
      sqlite: config.sqlite,
      registry: storageRegistry,
      secretKeys,
      siteBaseUrl: config.siteBaseUrl,
      allowPrivateEndpoints,
      probeHttpRequest: config.storageProfiles?.probeHttpRequest,
      auth: authDeps,
      now,
    }),
  );

  app.route(
    '/',
    createOwnerRoutes({ sqlite: config.sqlite, storage: storageRegistry, auth: authDeps, now }),
  );

  // 4. Upload pipeline & V2 URL ingest placeholder
  app.route(
    '/',
    createUploadRoutes({
      sqlite: config.sqlite,
      storage: storageRegistry,
      auth: authDeps,
      serialQueue: config.uploadQueue,
      now,
    }),
  );

  // 5. Private media, collections, and tags management APIs
  app.route(
    '/',
    createMediaRoutes({
      sqlite: config.sqlite,
      storage: storageRegistry,
      auth: authDeps,
      now,
    }),
  );
  app.route(
    '/',
    createCollectionRoutes({
      sqlite: config.sqlite,
      storage: storageRegistry,
      auth: authDeps,
      now,
    }),
  );

  // 6. Unknown /api/* routes always return structured JSON 404
  app.all('/api/*', (c) =>
    c.json(createApiErrorResponse('NOT_FOUND', 'API route not found'), 404),
  );

  // 7. Static web assets, dynamic OG HTML (/, /c/:slug, /m/:id), and 4 private SPA shells
  const web = createWebRoutes({
    sqlite: config.sqlite,
    storage: storageRegistry,
    sessionSecret: config.sessionSecret,
    siteTitle,
    siteDescription,
    siteBaseUrl: config.siteBaseUrl,
    webDistDir: config.webDistDir,
    now,
  });
  app.route('/', web.routes);

  // 8. Strict real HTTP 404 for all other unknown routes (zero private data leakage)
  app.notFound((c) => {
    if (c.req.path === '/api' || c.req.path.startsWith('/api/')) {
      return c.json(createApiErrorResponse('NOT_FOUND', 'API route not found'), 404);
    }
    return web.renderNotFound(c);
  });

  return app;
}
