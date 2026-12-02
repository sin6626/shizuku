import {
  createApiErrorResponse,
  type ApiTokenScope,
  type TokenScope,
} from '@shizuku/shared';
import type { Context, MiddlewareHandler } from 'hono';

import type { SqliteClient } from '../db/connection.js';
import { findActiveSession, readSessionCookie } from './session.js';
import { lookupActiveApiToken, touchApiTokenLastUsed } from './tokens.js';

export type AuthContext =
  | {
      readonly kind: 'session';
      readonly sessionId: string;
      readonly expiresAt: number;
      readonly scopes: readonly TokenScope[];
    }
  | {
      readonly kind: 'api_token';
      readonly tokenId: string;
      readonly tokenName: string;
      readonly scopes: readonly ApiTokenScope[];
    };

export interface AuthEnv {
  Variables: {
    auth: AuthContext;
  };
}

export interface AuthMiddlewareDeps {
  readonly sqlite: SqliteClient;
  readonly sessionSecret: string;
  readonly now?: () => number;
}

const ADMIN_SESSION_SCOPES: readonly TokenScope[] = ['read', 'write', 'admin'];

export function parseBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  return match?.[1] ?? null;
}

function getNowMs(deps: AuthMiddlewareDeps): number {
  return deps.now ? deps.now() : Date.now();
}

/**
 * Strictly requires an active Web Cookie Session.
 * Rejects any Bearer API token (valid token -> 403 Forbidden; invalid/revoked/missing -> 401 Unauthorized).
 */
export function requireAdminSession(deps: AuthMiddlewareDeps): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const authHeader = c.req.header('authorization');
    if (authHeader !== undefined) {
      const bearer = parseBearerToken(authHeader);
      if (bearer !== null && lookupActiveApiToken(deps.sqlite, bearer) !== null) {
        return c.json(
          createApiErrorResponse(
            'FORBIDDEN',
            'API tokens cannot access admin-only session endpoints',
          ),
          403,
        );
      }
      return c.json(createApiErrorResponse('UNAUTHORIZED', 'Authentication required'), 401);
    }

    const rawCookie = readSessionCookie(c);
    if (!rawCookie) {
      return c.json(createApiErrorResponse('UNAUTHORIZED', 'Admin session required'), 401);
    }

    const session = findActiveSession(deps.sqlite, rawCookie, deps.sessionSecret, getNowMs(deps));
    if (session === null) {
      return c.json(createApiErrorResponse('UNAUTHORIZED', 'Invalid or expired session'), 401);
    }

    c.set('auth', {
      kind: 'session',
      sessionId: session.id,
      expiresAt: session.expiresAt,
      scopes: ADMIN_SESSION_SCOPES,
    });
    await next();
  };
}

/**
 * Accepts either a valid admin Web Session (full read/write scope) or a Bearer API Token
 * that possesses `requiredScope`. Updates `last_used_at` on successful Bearer authentication.
 */
export function requireAuth(
  deps: AuthMiddlewareDeps,
  requiredScope: ApiTokenScope,
): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const nowMs = getNowMs(deps);
    const authHeader = c.req.header('authorization');

    if (authHeader !== undefined) {
      const bearer = parseBearerToken(authHeader);
      if (bearer === null) {
        return c.json(createApiErrorResponse('UNAUTHORIZED', 'Invalid Authorization header'), 401);
      }

      const token = lookupActiveApiToken(deps.sqlite, bearer);
      if (token === null) {
        return c.json(createApiErrorResponse('UNAUTHORIZED', 'Invalid or revoked API token'), 401);
      }

      if (!token.scopes.includes(requiredScope)) {
        return c.json(
          createApiErrorResponse(
            'FORBIDDEN',
            `API token lacks required "${requiredScope}" scope`,
          ),
          403,
        );
      }

      touchApiTokenLastUsed(deps.sqlite, token.id, nowMs);
      c.set('auth', {
        kind: 'api_token',
        tokenId: token.id,
        tokenName: token.name,
        scopes: token.scopes,
      });
      await next();
      return;
    }

    const rawCookie = readSessionCookie(c);
    if (!rawCookie) {
      return c.json(createApiErrorResponse('UNAUTHORIZED', 'Authentication required'), 401);
    }

    const session = findActiveSession(deps.sqlite, rawCookie, deps.sessionSecret, nowMs);
    if (session === null) {
      return c.json(createApiErrorResponse('UNAUTHORIZED', 'Invalid or expired session'), 401);
    }

    c.set('auth', {
      kind: 'session',
      sessionId: session.id,
      expiresAt: session.expiresAt,
      scopes: ADMIN_SESSION_SCOPES,
    });
    await next();
  };
}

export function getAuthContext(c: Context<AuthEnv>): AuthContext {
  return c.get('auth');
}
