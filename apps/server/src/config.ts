import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { HttpUrlSchema } from '@shizuku/shared';
import { z } from 'zod';

import { isValidScryptHash } from './auth/password.js';
import { DEFAULT_SESSION_TTL_DAYS } from './auth/session.js';

export const DEFAULT_SERVER_HOST = '127.0.0.1';
export const DEFAULT_DEV_PORT = 4180;
export const DEFAULT_VERIFY_PORT = 4190;
export const DEFAULT_SITE_TITLE = 'Shizuku';
export const DEFAULT_SITE_DESCRIPTION = 'Curated personal image library and gallery';
export const DEFAULT_WEB_DIST_DIR = 'apps/web/dist';
export const DEFAULT_DATABASE_PATH = './data/shizuku.db';
export const DEFAULT_LOCAL_STORAGE_DIR = './data/mock-s3';
export const MIN_SESSION_SECRET_LENGTH = 32;

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT_DIR = path.resolve(MODULE_DIR, '../../..');

export type StorageMode = 'local-mock' | 'r2';
export type NodeEnv = 'development' | 'production' | 'test';

export interface LocalMockStorageConfig {
  readonly mode: 'local-mock';
  readonly localStorageDir: string;
  readonly publicMediaBaseUrl: string;
}

export interface R2ModeStorageConfig {
  readonly mode: 'r2';
  readonly endpoint: string;
  readonly region: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly privateBucket: string;
  readonly publicBucket: string;
  readonly publicMediaBaseUrl: string;
}

export type ServerStorageConfig = LocalMockStorageConfig | R2ModeStorageConfig;

export interface OAuthClientConfig {
  readonly clientId: string;
  readonly clientSecret: string;
}

export interface OAuthConfig {
  readonly github: OAuthClientConfig | null;
  readonly google: OAuthClientConfig | null;
  /** Lowercased; a provider account gets in only with a verified email on this list. */
  readonly adminEmails: readonly string[];
  /** Origin the provider sends the browser back to; differs from siteBaseUrl only in local dev. */
  readonly callbackBaseUrl: string;
}

export interface ServerConfig {
  readonly host: string;
  readonly port: number;
  readonly nodeEnv: NodeEnv;
  readonly siteTitle: string;
  readonly siteDescription: string;
  readonly siteBaseUrl: string;
  readonly webDistDir: string;
  readonly databasePath: string;
  readonly adminPasswordHash: string;
  readonly sessionSecret: string;
  readonly storageEncryptionKey?: string;
  readonly storageAllowPrivateEndpoints: boolean;
  readonly sessionTtlDays: number;
  readonly secureCookie: boolean;
  readonly trustProxy: boolean;
  readonly storage: ServerStorageConfig;
  readonly oauth: OAuthConfig;
}

export class ConfigValidationError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid server configuration:\n- ${issues.join('\n- ')}`);
    this.name = 'ConfigValidationError';
    this.issues = issues;
  }
}

function readTrimmedEnv(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = env[key];
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseIntEnv(
  raw: string | undefined,
  defaultValue: number,
  min: number,
  max: number,
  name: string,
  issues: string[],
): number {
  if (raw === undefined) {
    return defaultValue;
  }
  if (!/^\d+$/.test(raw)) {
    issues.push(`${name} must be an integer between ${min} and ${max}`);
    return defaultValue;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    issues.push(`${name} must be an integer between ${min} and ${max}`);
    return defaultValue;
  }
  return parsed;
}

function parseBooleanEnv(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined) {
    return defaultValue;
  }
  const normalized = raw.toLowerCase();
  if (normalized === 'true' || normalized === '1') {
    return true;
  }
  if (normalized === 'false' || normalized === '0') {
    return false;
  }
  return defaultValue;
}

function isPlaceholderSecret(value: string): boolean {
  return /^replace_with_/i.test(value.trim());
}

function resolveWebDistDir(rawPath: string, cwd: string): string {
  if (path.isAbsolute(rawPath)) {
    return rawPath;
  }
  const fromCwd = path.resolve(cwd, rawPath);
  if (existsSync(fromCwd)) {
    return fromCwd;
  }
  const fromRepoRoot = path.resolve(REPO_ROOT_DIR, rawPath);
  if (existsSync(fromRepoRoot)) {
    return fromRepoRoot;
  }
  return fromCwd;
}

function resolveDatabasePath(rawPath: string, cwd: string): string {
  if (rawPath === ':memory:' || rawPath.startsWith('file:')) {
    return rawPath;
  }
  return path.isAbsolute(rawPath) ? rawPath : path.resolve(cwd, rawPath);
}

function readOAuthClient(
  env: NodeJS.ProcessEnv,
  prefix: 'GITHUB' | 'GOOGLE',
  issues: string[],
): OAuthClientConfig | null {
  const clientId = readTrimmedEnv(env, `${prefix}_CLIENT_ID`);
  const clientSecret = readTrimmedEnv(env, `${prefix}_CLIENT_SECRET`);
  if (clientId === undefined && clientSecret === undefined) {
    return null;
  }
  if (clientId === undefined || clientSecret === undefined) {
    issues.push(`${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET must be set together`);
    return null;
  }
  if (isPlaceholderSecret(clientId) || isPlaceholderSecret(clientSecret)) {
    issues.push(`${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET must not be placeholders`);
    return null;
  }
  return { clientId, clientSecret };
}

const AdminEmailSchema = z.string().email();

function readOAuthConfig(
  env: NodeJS.ProcessEnv,
  siteBaseUrl: string,
  issues: string[],
): OAuthConfig {
  const github = readOAuthClient(env, 'GITHUB', issues);
  const google = readOAuthClient(env, 'GOOGLE', issues);

  const adminEmails = [
    ...new Set(
      (readTrimmedEnv(env, 'ADMIN_EMAILS') ?? '')
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => entry.length > 0),
    ),
  ];
  if (adminEmails.some((entry) => !AdminEmailSchema.safeParse(entry).success)) {
    issues.push('ADMIN_EMAILS must be a comma-separated list of email addresses');
  }
  if ((github !== null || google !== null) && adminEmails.length === 0) {
    issues.push('ADMIN_EMAILS is required when GitHub or Google sign-in is configured');
  }

  const rawCallbackBaseUrl = readTrimmedEnv(env, 'OAUTH_CALLBACK_BASE_URL') ?? siteBaseUrl;
  if (!HttpUrlSchema.safeParse(rawCallbackBaseUrl).success) {
    issues.push('OAUTH_CALLBACK_BASE_URL must be a valid http(s) URL');
  }

  return {
    github,
    google,
    adminEmails,
    callbackBaseUrl: rawCallbackBaseUrl.replace(/\/+$/, ''),
  };
}

const NodeEnvSchema = z.enum(['development', 'production', 'test']);
const StorageModeSchema = z.enum(['local-mock', 'r2']);

/**
 * Parses and strictly validates Shizuku server environment variables.
 * Enforces valid `scrypt:` format for `ADMIN_PASSWORD_HASH` and non-placeholder secrets.
 */
export function loadServerConfig(
  env: NodeJS.ProcessEnv = process.env,
  options: { readonly cwd?: string } = {},
): ServerConfig {
  const cwd = options.cwd ?? process.cwd();
  const issues: string[] = [];

  const host = readTrimmedEnv(env, 'HOST') ?? DEFAULT_SERVER_HOST;
  const port = parseIntEnv(readTrimmedEnv(env, 'PORT'), DEFAULT_DEV_PORT, 0, 65535, 'PORT', issues);

  const rawNodeEnv = readTrimmedEnv(env, 'NODE_ENV') ?? 'development';
  const nodeEnvParsed = NodeEnvSchema.safeParse(rawNodeEnv);
  if (!nodeEnvParsed.success) {
    issues.push('NODE_ENV must be one of development, production, or test');
  }
  const nodeEnv: NodeEnv = nodeEnvParsed.success ? nodeEnvParsed.data : 'development';

  const siteTitle = readTrimmedEnv(env, 'SITE_TITLE') ?? DEFAULT_SITE_TITLE;
  const siteDescription = readTrimmedEnv(env, 'SITE_DESCRIPTION') ?? DEFAULT_SITE_DESCRIPTION;

  const rawSiteBaseUrl =
    readTrimmedEnv(env, 'SITE_BASE_URL') ?? `http://${host}:${port === 0 ? DEFAULT_DEV_PORT : port}`;
  if (!HttpUrlSchema.safeParse(rawSiteBaseUrl).success) {
    issues.push('SITE_BASE_URL must be a valid http(s) URL');
  }
  const siteBaseUrl = rawSiteBaseUrl.replace(/\/+$/, '');

  const rawWebDistDir = readTrimmedEnv(env, 'WEB_DIST_DIR') ?? DEFAULT_WEB_DIST_DIR;
  const webDistDir = resolveWebDistDir(rawWebDistDir, cwd);

  const rawDatabasePath = readTrimmedEnv(env, 'DATABASE_PATH') ?? DEFAULT_DATABASE_PATH;
  const databasePath = resolveDatabasePath(rawDatabasePath, cwd);

  const adminPasswordHash = readTrimmedEnv(env, 'ADMIN_PASSWORD_HASH') ?? '';
  if (!adminPasswordHash) {
    issues.push('ADMIN_PASSWORD_HASH is required');
  } else if (isPlaceholderSecret(adminPasswordHash) || !isValidScryptHash(adminPasswordHash)) {
    issues.push(
      'ADMIN_PASSWORD_HASH must be a valid scrypt hash in format "scrypt:<saltHex>:<keyHex>"',
    );
  }

  const sessionSecret = readTrimmedEnv(env, 'SESSION_SECRET') ?? '';
  if (!sessionSecret) {
    issues.push('SESSION_SECRET is required');
  } else if (
    isPlaceholderSecret(sessionSecret) ||
    sessionSecret.length < MIN_SESSION_SECRET_LENGTH
  ) {
    issues.push(
      `SESSION_SECRET must be at least ${MIN_SESSION_SECRET_LENGTH} characters and not a placeholder`,
    );
  }

  const storageEncryptionKey = readTrimmedEnv(env, 'STORAGE_ENCRYPTION_KEY');
  if (
    storageEncryptionKey !== undefined &&
    (isPlaceholderSecret(storageEncryptionKey) ||
      storageEncryptionKey.length < MIN_SESSION_SECRET_LENGTH)
  ) {
    issues.push(
      `STORAGE_ENCRYPTION_KEY must be at least ${MIN_SESSION_SECRET_LENGTH} characters and not a placeholder`,
    );
  }

  const storageAllowPrivateEndpoints = parseBooleanEnv(
    readTrimmedEnv(env, 'STORAGE_ALLOW_PRIVATE_ENDPOINTS'),
    false,
  );

  const sessionTtlDays = parseIntEnv(
    readTrimmedEnv(env, 'SESSION_TTL_DAYS'),
    DEFAULT_SESSION_TTL_DAYS,
    1,
    365,
    'SESSION_TTL_DAYS',
    issues,
  );

  const secureCookie = parseBooleanEnv(
    readTrimmedEnv(env, 'SECURE_COOKIE'),
    nodeEnv === 'production',
  );
  const trustProxy = parseBooleanEnv(readTrimmedEnv(env, 'TRUST_PROXY'), false);

  const rawStorageMode = readTrimmedEnv(env, 'STORAGE_MODE') ?? 'local-mock';
  const storageModeParsed = StorageModeSchema.safeParse(rawStorageMode);
  if (!storageModeParsed.success) {
    issues.push('STORAGE_MODE must be either "local-mock" or "r2"');
  }
  const storageMode: StorageMode = storageModeParsed.success
    ? storageModeParsed.data
    : 'local-mock';

  let storage: ServerStorageConfig;
  if (storageMode === 'local-mock') {
    const rawLocalDir = readTrimmedEnv(env, 'LOCAL_STORAGE_DIR') ?? DEFAULT_LOCAL_STORAGE_DIR;
    const localStorageDir = path.isAbsolute(rawLocalDir)
      ? rawLocalDir
      : path.resolve(cwd, rawLocalDir);
    const rawPublicMediaBaseUrl =
      readTrimmedEnv(env, 'PUBLIC_MEDIA_BASE_URL') ?? `${siteBaseUrl}/_mock-s3/public`;
    if (!HttpUrlSchema.safeParse(rawPublicMediaBaseUrl).success) {
      issues.push('PUBLIC_MEDIA_BASE_URL must be a valid http(s) URL');
    }

    storage = {
      mode: 'local-mock',
      localStorageDir,
      publicMediaBaseUrl: rawPublicMediaBaseUrl.replace(/\/+$/, ''),
    };
  } else {
    const endpoint = readTrimmedEnv(env, 'R2_ENDPOINT') ?? '';
    const region = readTrimmedEnv(env, 'R2_REGION') ?? 'auto';
    const accessKeyId = readTrimmedEnv(env, 'R2_ACCESS_KEY_ID') ?? '';
    const secretAccessKey = readTrimmedEnv(env, 'R2_SECRET_ACCESS_KEY') ?? '';
    const privateBucket = readTrimmedEnv(env, 'R2_PRIVATE_BUCKET') ?? '';
    const publicBucket = readTrimmedEnv(env, 'R2_PUBLIC_BUCKET') ?? '';
    const publicMediaBaseUrl = readTrimmedEnv(env, 'PUBLIC_MEDIA_BASE_URL') ?? '';

    if (!endpoint || !HttpUrlSchema.safeParse(endpoint).success) {
      issues.push('R2_ENDPOINT must be a valid http(s) URL when STORAGE_MODE=r2');
    }
    if (!accessKeyId || isPlaceholderSecret(accessKeyId)) {
      issues.push('R2_ACCESS_KEY_ID is required when STORAGE_MODE=r2');
    }
    if (!secretAccessKey || isPlaceholderSecret(secretAccessKey)) {
      issues.push('R2_SECRET_ACCESS_KEY is required when STORAGE_MODE=r2');
    }
    if (!privateBucket) {
      issues.push('R2_PRIVATE_BUCKET is required when STORAGE_MODE=r2');
    }
    if (!publicBucket) {
      issues.push('R2_PUBLIC_BUCKET is required when STORAGE_MODE=r2');
    }
    if (privateBucket && publicBucket && privateBucket === publicBucket) {
      issues.push('R2_PRIVATE_BUCKET and R2_PUBLIC_BUCKET must be distinct buckets');
    }
    if (!publicMediaBaseUrl || !HttpUrlSchema.safeParse(publicMediaBaseUrl).success) {
      issues.push('PUBLIC_MEDIA_BASE_URL must be a valid http(s) URL when STORAGE_MODE=r2');
    }

    storage = {
      mode: 'r2',
      endpoint: endpoint.replace(/\/+$/, ''),
      region,
      accessKeyId,
      secretAccessKey,
      privateBucket,
      publicBucket,
      publicMediaBaseUrl: publicMediaBaseUrl.replace(/\/+$/, ''),
    };
  }

  const oauth = readOAuthConfig(env, siteBaseUrl, issues);

  if (issues.length > 0) {
    throw new ConfigValidationError(issues);
  }

  return {
    host,
    port,
    nodeEnv,
    siteTitle,
    siteDescription,
    siteBaseUrl,
    webDistDir,
    databasePath,
    adminPasswordHash,
    sessionSecret,
    ...(storageEncryptionKey !== undefined ? { storageEncryptionKey } : {}),
    storageAllowPrivateEndpoints,
    sessionTtlDays,
    secureCookie,
    trustProxy,
    storage,
    oauth,
  };
}
