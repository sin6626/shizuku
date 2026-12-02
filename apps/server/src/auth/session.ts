import { createHmac, randomBytes } from 'node:crypto';

import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { ulid } from 'ulid';

import type { SqliteClient } from '../db/connection.js';

export const SESSION_COOKIE_NAME = 'shizuku_session';
export const DEFAULT_SESSION_TTL_DAYS = 30;
const MS_PER_DAY = 86_400_000;

export interface ActiveSession {
  readonly id: string;
  readonly expiresAt: number;
  readonly createdAt: number;
}

export interface CreatedSession {
  readonly session: ActiveSession;
  readonly rawToken: string;
  readonly maxAgeSeconds: number;
}

interface SessionRow {
  readonly id: string;
  readonly expires_at: number;
  readonly created_at: number;
}

export function hashSessionToken(rawToken: string, sessionSecret: string): string {
  if (sessionSecret.length === 0) {
    throw new Error('sessionSecret must be a non-empty string');
  }
  return createHmac('sha256', sessionSecret).update(rawToken, 'utf8').digest('hex');
}

export function createSession(
  sqlite: SqliteClient,
  options: {
    readonly sessionSecret: string;
    readonly ttlDays?: number;
    readonly nowMs: number;
  },
): CreatedSession {
  const ttlDays = options.ttlDays ?? DEFAULT_SESSION_TTL_DAYS;
  const ttlMs = Math.max(1, ttlDays) * MS_PER_DAY;
  const rawToken = randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken, options.sessionSecret);
  const id = ulid(options.nowMs);
  const expiresAt = options.nowMs + ttlMs;

  sqlite
    .prepare(
      `INSERT INTO sessions (id, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(id, tokenHash, expiresAt, options.nowMs);

  return {
    session: { id, expiresAt, createdAt: options.nowMs },
    rawToken,
    maxAgeSeconds: Math.floor(ttlMs / 1000),
  };
}

export function findActiveSession(
  sqlite: SqliteClient,
  rawToken: string,
  sessionSecret: string,
  nowMs: number,
): ActiveSession | null {
  if (rawToken.length === 0) {
    return null;
  }

  const tokenHash = hashSessionToken(rawToken, sessionSecret);
  const row = sqlite
    .prepare<[string], SessionRow>(
      'SELECT id, expires_at, created_at FROM sessions WHERE token_hash = ?',
    )
    .get(tokenHash);

  if (row === undefined) {
    return null;
  }

  if (row.expires_at <= nowMs) {
    sqlite.prepare('DELETE FROM sessions WHERE id = ?').run(row.id);
    return null;
  }

  return {
    id: row.id,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

export function revokeSessionByRawToken(
  sqlite: SqliteClient,
  rawToken: string,
  sessionSecret: string,
): boolean {
  if (rawToken.length === 0) {
    return false;
  }
  const tokenHash = hashSessionToken(rawToken, sessionSecret);
  const result = sqlite.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  return result.changes > 0;
}

export function purgeExpiredSessions(sqlite: SqliteClient, nowMs: number): number {
  const result = sqlite.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowMs);
  return result.changes;
}

export function readSessionCookie(c: Context): string | undefined {
  return getCookie(c, SESSION_COOKIE_NAME);
}

export function setSessionCookie(
  c: Context,
  rawToken: string,
  options: { readonly maxAgeSeconds: number; readonly secure: boolean },
): void {
  setCookie(c, SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: options.maxAgeSeconds,
    secure: options.secure,
  });
}

export function clearSessionCookie(c: Context, options: { readonly secure: boolean }): void {
  deleteCookie(c, SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    secure: options.secure,
  });
}
