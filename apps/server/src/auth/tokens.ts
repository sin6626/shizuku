import { createHash, randomBytes } from 'node:crypto';

import {
  API_TOKEN_PREFIX,
  ApiTokenScopeSchema,
  ApiTokenSummarySchema,
  type ApiTokenScope,
  type ApiTokenSummary,
  type CreateApiTokenInput,
  type CreateApiTokenResponse,
} from '@shizuku/shared';
import { ulid } from 'ulid';
import { z } from 'zod';

import type { SqliteClient } from '../db/connection.js';

interface ApiTokenRow {
  readonly id: string;
  readonly name: string;
  readonly token_prefix: string;
  readonly scopes: string;
  readonly last_used_at: number | null;
  readonly created_at: number;
  readonly revoked_at: number | null;
}

export interface AuthenticatedApiToken {
  readonly id: string;
  readonly name: string;
  readonly scopes: readonly ApiTokenScope[];
}

export interface RevokedApiTokenResult {
  readonly id: string;
  readonly revokedAt: number;
}

const StoredScopesSchema = z.array(ApiTokenScopeSchema).min(1);

export function hashApiToken(plainToken: string): string {
  return createHash('sha256').update(plainToken, 'utf8').digest('hex');
}

export function generatePlainApiToken(): string {
  return `${API_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
}

function parseStoredScopes(rawScopes: string): ApiTokenScope[] | null {
  try {
    const parsedJson: unknown = JSON.parse(rawScopes);
    const validated = StoredScopesSchema.safeParse(parsedJson);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

function mapTokenRowToSummary(row: ApiTokenRow): ApiTokenSummary {
  const scopes = parseStoredScopes(row.scopes);
  if (scopes === null) {
    throw new Error(`Corrupted scopes stored for API token ${row.id}`);
  }
  return ApiTokenSummarySchema.parse({
    id: row.id,
    name: row.name,
    tokenPrefix: row.token_prefix,
    scopes,
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
  });
}

export function createApiToken(
  sqlite: SqliteClient,
  input: CreateApiTokenInput,
  nowMs: number,
): CreateApiTokenResponse {
  const id = ulid(nowMs);
  const plainToken = generatePlainApiToken();
  const tokenPrefix = plainToken.slice(0, 10);
  const tokenHash = hashApiToken(plainToken);
  const scopesJson = JSON.stringify(input.scopes);

  sqlite
    .prepare(
      `INSERT INTO api_tokens (id, name, token_prefix, token_hash, scopes, last_used_at, created_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, NULL)`,
    )
    .run(id, input.name, tokenPrefix, tokenHash, scopesJson, nowMs);

  const token = ApiTokenSummarySchema.parse({
    id,
    name: input.name,
    tokenPrefix,
    scopes: [...input.scopes],
    lastUsedAt: null,
    createdAt: nowMs,
    revokedAt: null,
  });

  return { token, plainToken };
}

export function listApiTokens(sqlite: SqliteClient): ApiTokenSummary[] {
  const rows = sqlite
    .prepare<[], ApiTokenRow>(
      `SELECT id, name, token_prefix, scopes, last_used_at, created_at, revoked_at
       FROM api_tokens
       ORDER BY created_at DESC, id DESC`,
    )
    .all();

  return rows.map(mapTokenRowToSummary);
}

export function revokeApiToken(
  sqlite: SqliteClient,
  id: string,
  nowMs: number,
): RevokedApiTokenResult | null {
  const existing = sqlite
    .prepare<[string], { readonly id: string; readonly revoked_at: number | null }>(
      'SELECT id, revoked_at FROM api_tokens WHERE id = ?',
    )
    .get(id);

  if (existing === undefined) {
    return null;
  }

  if (existing.revoked_at !== null) {
    return { id: existing.id, revokedAt: existing.revoked_at };
  }

  sqlite.prepare('UPDATE api_tokens SET revoked_at = ? WHERE id = ?').run(nowMs, id);
  return { id, revokedAt: nowMs };
}

export function lookupActiveApiToken(
  sqlite: SqliteClient,
  plainToken: string,
): AuthenticatedApiToken | null {
  if (plainToken.length === 0) {
    return null;
  }

  const tokenHash = hashApiToken(plainToken);
  const row = sqlite
    .prepare<[string], { readonly id: string; readonly name: string; readonly scopes: string }>(
      `SELECT id, name, scopes
       FROM api_tokens
       WHERE token_hash = ? AND revoked_at IS NULL`,
    )
    .get(tokenHash);

  if (row === undefined) {
    return null;
  }

  const scopes = parseStoredScopes(row.scopes);
  if (scopes === null) {
    return null;
  }

  return {
    id: row.id,
    name: row.name,
    scopes,
  };
}

export function touchApiTokenLastUsed(
  sqlite: SqliteClient,
  tokenId: string,
  nowMs: number,
): void {
  sqlite.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(nowMs, tokenId);
}
