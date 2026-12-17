import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { HealthResponseSchema } from '@shizuku/shared';
import { afterEach, describe, expect, it } from 'vitest';

import { hashPassword } from '../auth/password.js';
import {
  ConfigValidationError,
  DEFAULT_DEV_PORT,
  DEFAULT_SERVER_HOST,
  DEFAULT_VERIFY_PORT,
  loadServerConfig,
} from '../config.js';
import { startServer, type StartedServer } from '../server.js';

const VALID_SESSION_SECRET = 'server-entry-test-secret-0123456789abcdef0123456789abcdef';
const SERVER_ENTRY_TS_PATH = fileURLToPath(new URL('../server.ts', import.meta.url));
const SERVER_PKG_DIR = path.resolve(path.dirname(SERVER_ENTRY_TS_PATH), '..');

describe('Server configuration validation and graceful HTTP lifecycle', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) {
        await fn();
      }
    }
  });

  it('validates default 4180 / verify 4190 ports, scrypt hash format, session secret, and R2 requirements', async () => {
    const validHash = await hashPassword('strong-admin-password');

    const defaultCfg = loadServerConfig({
      ADMIN_PASSWORD_HASH: validHash,
      SESSION_SECRET: VALID_SESSION_SECRET,
    });
    expect(defaultCfg.host).toBe(DEFAULT_SERVER_HOST);
    expect(defaultCfg.port).toBe(DEFAULT_DEV_PORT);
    expect(defaultCfg.storage.mode).toBe('local-mock');

    const verifyCfg = loadServerConfig({
      PORT: String(DEFAULT_VERIFY_PORT),
      ADMIN_PASSWORD_HASH: validHash,
      SESSION_SECRET: VALID_SESSION_SECRET,
    });
    expect(verifyCfg.port).toBe(4190);
    expect(verifyCfg.siteBaseUrl).toBe('http://127.0.0.1:4190');

    // Reject plaintext password or placeholder ADMIN_PASSWORD_HASH
    expect(() =>
      loadServerConfig({
        ADMIN_PASSWORD_HASH: 'plaintext-password',
        SESSION_SECRET: VALID_SESSION_SECRET,
      }),
    ).toThrow(ConfigValidationError);

    expect(() =>
      loadServerConfig({
        ADMIN_PASSWORD_HASH: 'replace_with_scrypt_password_hash',
        SESSION_SECRET: VALID_SESSION_SECRET,
      }),
    ).toThrow(ConfigValidationError);

    // Reject short / placeholder SESSION_SECRET
    expect(() =>
      loadServerConfig({
        ADMIN_PASSWORD_HASH: validHash,
        SESSION_SECRET: 'too-short',
      }),
    ).toThrow(ConfigValidationError);

    // Reject incomplete R2 config and same private/public bucket name
    expect(() =>
      loadServerConfig({
        ADMIN_PASSWORD_HASH: validHash,
        SESSION_SECRET: VALID_SESSION_SECRET,
        STORAGE_MODE: 'r2',
      }),
    ).toThrow(ConfigValidationError);

    expect(() =>
      loadServerConfig({
        ADMIN_PASSWORD_HASH: validHash,
        SESSION_SECRET: VALID_SESSION_SECRET,
        STORAGE_MODE: 'r2',
        R2_ENDPOINT: 'https://example-account.r2.cloudflarestorage.com',
        R2_ACCESS_KEY_ID: 'key-id-123',
        R2_SECRET_ACCESS_KEY: 'secret-key-456',
        R2_PRIVATE_BUCKET: 'same-bucket',
        R2_PUBLIC_BUCKET: 'same-bucket',
        PUBLIC_MEDIA_BASE_URL: 'https://cdn.example.com',
      }),
    ).toThrow(ConfigValidationError);

    const validR2Cfg = loadServerConfig({
      ADMIN_PASSWORD_HASH: validHash,
      SESSION_SECRET: VALID_SESSION_SECRET,
      STORAGE_MODE: 'r2',
      R2_ENDPOINT: 'https://example-account.r2.cloudflarestorage.com',
      R2_ACCESS_KEY_ID: 'key-id-123',
      R2_SECRET_ACCESS_KEY: 'secret-key-456',
      R2_PRIVATE_BUCKET: 'shizuku-private',
      R2_PUBLIC_BUCKET: 'shizuku-public',
      PUBLIC_MEDIA_BASE_URL: 'https://cdn.example.com',
    });
    expect(validR2Cfg.storage.mode).toBe('r2');
    expect(validR2Cfg.storageEncryptionKey).toBeUndefined();
    expect(validR2Cfg.storageAllowPrivateEndpoints).toBe(false);

    // STORAGE_ENCRYPTION_KEY validation & STORAGE_ALLOW_PRIVATE_ENDPOINTS default
    expect(() =>
      loadServerConfig({
        ADMIN_PASSWORD_HASH: validHash,
        SESSION_SECRET: VALID_SESSION_SECRET,
        STORAGE_ENCRYPTION_KEY: 'too-short-key',
      }),
    ).toThrow(ConfigValidationError);

    expect(() =>
      loadServerConfig({
        ADMIN_PASSWORD_HASH: validHash,
        SESSION_SECRET: VALID_SESSION_SECRET,
        STORAGE_ENCRYPTION_KEY: 'replace_with_64_char_storage_encryption_key_placeholder',
      }),
    ).toThrow(ConfigValidationError);

    const customStorageCfg = loadServerConfig({
      NODE_ENV: 'production',
      ADMIN_PASSWORD_HASH: validHash,
      SESSION_SECRET: VALID_SESSION_SECRET,
      STORAGE_ENCRYPTION_KEY: 'dedicated-storage-encryption-key-0123456789abcdef',
      STORAGE_ALLOW_PRIVATE_ENDPOINTS: 'true',
    });
    expect(customStorageCfg.storageEncryptionKey).toBe(
      'dedicated-storage-encryption-key-0123456789abcdef',
    );
    expect(customStorageCfg.storageAllowPrivateEndpoints).toBe(true);
  });

  it('reads GitHub / Google sign-in settings and rejects half-configured or unsafe ones', async () => {
    const base = {
      ADMIN_PASSWORD_HASH: await hashPassword('strong-admin-password'),
      SESSION_SECRET: VALID_SESSION_SECRET,
      SITE_BASE_URL: 'https://pics.example.com/',
    };

    // Password only: no provider, callback defaults to the site
    expect(loadServerConfig(base).oauth).toEqual({
      github: null,
      google: null,
      adminEmails: [],
      callbackBaseUrl: 'https://pics.example.com',
    });

    expect(
      loadServerConfig({
        ...base,
        GITHUB_CLIENT_ID: 'gh-id',
        GITHUB_CLIENT_SECRET: 'gh-secret',
        GOOGLE_CLIENT_ID: 'g-id',
        GOOGLE_CLIENT_SECRET: 'g-secret',
        ADMIN_EMAILS: ' Owner@Example.com , backup@example.com,',
        OAUTH_CALLBACK_BASE_URL: 'http://127.0.0.1:4181/',
      }).oauth,
    ).toEqual({
      github: { clientId: 'gh-id', clientSecret: 'gh-secret' },
      google: { clientId: 'g-id', clientSecret: 'g-secret' },
      adminEmails: ['owner@example.com', 'backup@example.com'],
      callbackBaseUrl: 'http://127.0.0.1:4181',
    });

    const rejects: Array<[Record<string, string>, string]> = [
      [{ GITHUB_CLIENT_ID: 'gh-id', ADMIN_EMAILS: 'owner@example.com' }, 'GITHUB_CLIENT_SECRET'],
      [{ GOOGLE_CLIENT_SECRET: 'g-secret', ADMIN_EMAILS: 'owner@example.com' }, 'GOOGLE_CLIENT_ID'],
      [
        {
          GITHUB_CLIENT_ID: 'replace_with_github_client_id',
          GITHUB_CLIENT_SECRET: 'gh-secret',
          ADMIN_EMAILS: 'owner@example.com',
        },
        'placeholder',
      ],
      [{ GOOGLE_CLIENT_ID: 'g-id', GOOGLE_CLIENT_SECRET: 'g-secret' }, 'ADMIN_EMAILS'],
      [{ ADMIN_EMAILS: 'owner@example.com, not-an-email' }, 'ADMIN_EMAILS'],
      [{ OAUTH_CALLBACK_BASE_URL: 'ftp://127.0.0.1:4181' }, 'OAUTH_CALLBACK_BASE_URL'],
    ];
    for (const [env, mentions] of rejects) {
      let caught: unknown;
      try {
        loadServerConfig({ ...base, ...env });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ConfigValidationError);
      expect((caught as ConfigValidationError).issues).toEqual([expect.stringContaining(mentions)]);
    }
  });

  it('starts a real HTTP server with WAL SQLite, serves routes end-to-end, and shuts down cleanly', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'shizuku-server-entry-'));
    let started: StartedServer | null = null;
    cleanups.push(async () => {
      if (started) {
        await started.close();
      }
      await rm(tmpDir, { recursive: true, force: true });
    });

    const password = 'live-server-password-99';
    const adminHash = await hashPassword(password);

    started = await startServer({
      env: {
        HOST: '127.0.0.1',
        PORT: '0',
        NODE_ENV: 'test',
        DATABASE_PATH: path.join(tmpDir, 'live.db'),
        LOCAL_STORAGE_DIR: path.join(tmpDir, 'mock-s3'),
        WEB_DIST_DIR: path.join(tmpDir, 'no-web-dist'),
        ADMIN_PASSWORD_HASH: adminHash,
        SESSION_SECRET: VALID_SESSION_SECRET,
        SITE_TITLE: 'Shizuku Live',
      },
      maintenanceInitialDelayMs: 60_000,
    });

    expect(started.port).toBeGreaterThan(0);
    expect(started.db.sqlite.open).toBe(true);
    expect(String(started.db.sqlite.pragma('journal_mode', { simple: true })).toLowerCase()).toBe(
      'wal',
    );

    const healthRes = await fetch(`${started.baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(HealthResponseSchema.parse(await healthRes.json())).toEqual({
      ok: true,
      db: 'ok',
      storage: 'ok',
      version: '0.1.0',
    });

    const homeRes = await fetch(`${started.baseUrl}/`);
    expect(homeRes.status).toBe(200);
    expect(await homeRes.text()).toContain('<meta property="og:title" content="Shizuku Live" />');

    const loginShellRes = await fetch(`${started.baseUrl}/login`);
    expect(loginShellRes.status).toBe(200);

    const notFoundRes = await fetch(`${started.baseUrl}/totally-unknown-path`);
    expect(notFoundRes.status).toBe(404);

    // End-to-end admin login against mounted auth routes
    const loginRes = await fetch(`${started.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers.get('set-cookie')).toContain('shizuku_session=');

    const liveUrl = `${started.baseUrl}/api/health`;
    await started.close();
    // Idempotent second close must not throw
    await started.close();

    expect(started.db.sqlite.open).toBe(false);
    await expect(fetch(liveUrl)).rejects.toThrow();
    started = null;
  });

  it('handles SIGTERM gracefully in a standalone server process and exits with code 0', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'shizuku-sigterm-'));
    const adminHash = await hashPassword('sigterm-test-password');
    // Plain node with tsx as a loader: the signal reaches the server itself. The tsx CLI sits in between and relays
    // signals, giving the child only 30ms to acknowledge before it SIGKILLs it and exits 143, which a busy CI machine misses.
    const child = spawn(process.execPath, ['--import', 'tsx', SERVER_ENTRY_TS_PATH], {
      cwd: SERVER_PKG_DIR,
      env: {
        ...process.env,
        SHIZUKU_SKIP_DOTENV: '1',
        HOST: '127.0.0.1',
        PORT: '0',
        NODE_ENV: 'test',
        DATABASE_PATH: path.join(tmpDir, 'sigterm.db'),
        LOCAL_STORAGE_DIR: path.join(tmpDir, 'mock-s3'),
        WEB_DIST_DIR: path.join(tmpDir, 'no-web-dist'),
        ADMIN_PASSWORD_HASH: adminHash,
        SESSION_SECRET: VALID_SESSION_SECRET,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    cleanups.push(async () => {
      if (child.exitCode === null) {
        child.kill('SIGKILL');
      }
      await rm(tmpDir, { recursive: true, force: true });
    });

    const listenedBaseUrl = await new Promise<string>((resolve, reject) => {
      let stdoutBuf = '';
      let stderrBuf = '';
      const timer = setTimeout(() => {
        reject(new Error(`Server process did not start in time. stdout=${stdoutBuf} stderr=${stderrBuf}`));
      }, 10_000);

      child.stdout.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf8');
        const match = /Server listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(stdoutBuf);
        if (match?.[1]) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8');
      });
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        reject(
          new Error(
            `Server process exited early (code=${String(code)}, signal=${String(signal)}). stderr=${stderrBuf}`,
          ),
        );
      });
    });

    const healthRes = await fetch(`${listenedBaseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(HealthResponseSchema.parse(await healthRes.json()).ok).toBe(true);

    const exitResult = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Server did not exit on SIGTERM')), 5000);
        child.once('exit', (code, signal) => {
          clearTimeout(timer);
          resolve({ code, signal });
        });
        child.kill('SIGTERM');
      },
    );

    expect(exitResult.code).toBe(0);
    expect(exitResult.signal).toBeNull();
  });
});
