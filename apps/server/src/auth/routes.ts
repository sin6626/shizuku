import {
  AuthMeResponseSchema,
  CreateApiTokenInputSchema,
  LoginInputSchema,
  createApiErrorResponse,
  type OAuthProvider,
  type TokenScope,
} from '@shizuku/shared';
import { Hono, type Context } from 'hono';

import type { SqliteClient } from '../db/connection.js';
import { requireAdminSession, type AuthEnv } from './middleware.js';
import { verifyPassword } from './password.js';
import { LoginRateLimiter, resolveClientIp } from './rate-limit.js';
import {
  clearSessionCookie,
  createSession,
  DEFAULT_SESSION_TTL_DAYS,
  findActiveSession,
  readSessionCookie,
  revokeSessionByRawToken,
  setSessionCookie,
} from './session.js';
import { createApiToken, listApiTokens, revokeApiToken } from './tokens.js';

export interface AuthRoutesConfig {
  readonly sqlite: SqliteClient;
  readonly adminPasswordHash: string;
  readonly sessionSecret: string;
  readonly sessionTtlDays?: number;
  readonly secureCookie?: boolean;
  readonly trustProxy?: boolean;
  readonly rateLimiter?: LoginRateLimiter;
  readonly getClientKey?: (c: Context) => string;
  readonly now?: () => number;
  /** Shown to signed-out visitors of `/auth/me` so the login page offers these buttons. */
  readonly oauthProviders?: readonly OAuthProvider[];
}

const ADMIN_SESSION_SCOPES: readonly TokenScope[] = ['read', 'write', 'admin'];

async function parseJsonBody(c: Context): Promise<{ ok: true; data: unknown } | { ok: false }> {
  try {
    const data: unknown = await c.req.json();
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}

export function createAuthRoutes(config: AuthRoutesConfig): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const now = config.now ?? (() => Date.now());
  const secureCookie = config.secureCookie ?? process.env.NODE_ENV === 'production';
  const sessionTtlDays = config.sessionTtlDays ?? DEFAULT_SESSION_TTL_DAYS;
  const rateLimiter = config.rateLimiter ?? new LoginRateLimiter({ now });
  const getClientKey =
    config.getClientKey ?? ((c: Context) => resolveClientIp(c, { trustProxy: config.trustProxy }));

  app.use('/api/v1/auth/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });

  app.post('/api/v1/auth/login', async (c) => {
    const clientKey = getClientKey(c);
    const limitCheck = rateLimiter.check(clientKey);
    if (!limitCheck.allowed) {
      c.header('Retry-After', String(limitCheck.retryAfterSeconds));
      return c.json(
        createApiErrorResponse('RATE_LIMITED', 'Too many login attempts; please try again later', {
          retryAfterSeconds: limitCheck.retryAfterSeconds,
        }),
        429,
      );
    }

    const body = await parseJsonBody(c);
    if (!body.ok) {
      return c.json(createApiErrorResponse('VALIDATION_ERROR', 'Invalid JSON request body'), 400);
    }

    const parsed = LoginInputSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid login payload', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    // Atomically reserve an attempt slot synchronously before async scrypt verification
    const attempt = rateLimiter.consume(clientKey);
    if (!attempt.allowed) {
      c.header('Retry-After', String(attempt.retryAfterSeconds));
      return c.json(
        createApiErrorResponse('RATE_LIMITED', 'Too many login attempts; please try again later', {
          retryAfterSeconds: attempt.retryAfterSeconds,
        }),
        429,
      );
    }

    const valid = await verifyPassword(parsed.data.password, config.adminPasswordHash);
    if (!valid) {
      if (attempt.remaining === 0 && attempt.retryAfterSeconds > 0) {
        c.header('Retry-After', String(attempt.retryAfterSeconds));
      }
      return c.json(createApiErrorResponse('UNAUTHORIZED', 'Invalid password'), 401);
    }

    rateLimiter.reset(clientKey);
    const created = createSession(config.sqlite, {
      sessionSecret: config.sessionSecret,
      ttlDays: sessionTtlDays,
      nowMs: now(),
    });
    setSessionCookie(c, created.rawToken, {
      maxAgeSeconds: created.maxAgeSeconds,
      secure: secureCookie,
    });

    return c.json(
      AuthMeResponseSchema.parse({
        authenticated: true,
        scopes: [...ADMIN_SESSION_SCOPES],
        expiresAt: created.session.expiresAt,
      }),
      200,
    );
  });

  app.post('/api/v1/auth/logout', (c) => {
    const rawToken = readSessionCookie(c);
    if (rawToken) {
      revokeSessionByRawToken(config.sqlite, rawToken, config.sessionSecret);
    }
    clearSessionCookie(c, { secure: secureCookie });
    return c.json(AuthMeResponseSchema.parse({ authenticated: false }), 200);
  });

  app.get('/api/v1/auth/me', (c) => {
    const rawToken = readSessionCookie(c);
    const session = rawToken
      ? findActiveSession(config.sqlite, rawToken, config.sessionSecret, now())
      : null;
    if (session === null) {
      return c.json(
        AuthMeResponseSchema.parse({
          authenticated: false,
          providers: [...(config.oauthProviders ?? [])],
        }),
        200,
      );
    }

    return c.json(
      AuthMeResponseSchema.parse({
        authenticated: true,
        scopes: [...ADMIN_SESSION_SCOPES],
        expiresAt: session.expiresAt,
      }),
      200,
    );
  });

  return app;
}

export function createTokenRoutes(config: {
  readonly sqlite: SqliteClient;
  readonly sessionSecret: string;
  readonly now?: () => number;
}): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const now = config.now ?? (() => Date.now());
  const adminOnly = requireAdminSession({
    sqlite: config.sqlite,
    sessionSecret: config.sessionSecret,
    now,
  });

  app.use('/api/v1/tokens', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.use('/api/v1/tokens/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.use('/api/v1/tokens', adminOnly);
  app.use('/api/v1/tokens/*', adminOnly);

  app.get('/api/v1/tokens', (c) => {
    const items = listApiTokens(config.sqlite);
    return c.json({ items }, 200);
  });

  app.post('/api/v1/tokens', async (c) => {
    const body = await parseJsonBody(c);
    if (!body.ok) {
      return c.json(createApiErrorResponse('VALIDATION_ERROR', 'Invalid JSON request body'), 400);
    }

    const parsed = CreateApiTokenInputSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        createApiErrorResponse('VALIDATION_ERROR', 'Invalid API token payload', {
          issues: parsed.error.issues,
        }),
        400,
      );
    }

    const created = createApiToken(config.sqlite, parsed.data, now());
    return c.json(created, 201);
  });

  app.delete('/api/v1/tokens/:id', (c) => {
    const id = c.req.param('id');
    const revoked = revokeApiToken(config.sqlite, id, now());
    if (revoked === null) {
      return c.json(createApiErrorResponse('NOT_FOUND', 'API token not found'), 404);
    }
    return c.json(revoked, 200);
  });

  return app;
}
