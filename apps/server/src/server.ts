import { existsSync, realpathSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { serve, type ServerType } from '@hono/node-server';

import { createApp, type ErrorLogger } from './app.js';
import { loadServerConfig, type ServerConfig } from './config.js';
import { createDatabase, type DatabaseHandle } from './db/connection.js';
import {
  startDailyMaintenanceScheduler,
  type MaintenanceSchedulerHandle,
} from './maintenance/daily.js';
import { LocalS3MockAdapter } from './storage/local-mock.js';
import { R2StorageAdapter } from './storage/r2.js';
import { StorageRegistry, createGuardedProfileAdapter } from './storage/registry.js';
import { buildStorageSecretKeys } from './storage/secret-box.js';
import type { StorageAdapter } from './storage/types.js';

export interface StartedServer {
  readonly config: ServerConfig;
  readonly host: string;
  readonly port: number;
  readonly baseUrl: string;
  readonly db: DatabaseHandle;
  readonly storage: StorageAdapter;
  readonly storageRegistry: StorageRegistry;
  readonly maintenance: MaintenanceSchedulerHandle | null;
  readonly httpServer: ServerType;
  close(): Promise<void>;
}

export interface StartServerOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly cwd?: string;
  readonly config?: ServerConfig;
  readonly version?: string;
  readonly enableMaintenanceScheduler?: boolean;
  readonly maintenanceInitialDelayMs?: number;
  readonly maintenanceIntervalMs?: number;
  readonly onMaintenanceError?: (err: unknown) => void;
  readonly logger?: ErrorLogger;
}

function createStorageFromConfig(config: ServerConfig): StorageAdapter {
  if (config.storage.mode === 'local-mock') {
    const allowedOrigins = new Set<string>();
    try {
      allowedOrigins.add(new URL(config.siteBaseUrl).origin);
    } catch {
      // Fall back to wildcard CORS in LocalS3MockAdapter if base URL is non-standard.
    }
    if (
      config.nodeEnv !== 'production' ||
      config.host === '127.0.0.1' ||
      config.host === 'localhost'
    ) {
      allowedOrigins.add('http://127.0.0.1:4181');
      allowedOrigins.add('http://localhost:4181');
      allowedOrigins.add('http://127.0.0.1:4191');
      allowedOrigins.add('http://localhost:4191');
    }

    return new LocalS3MockAdapter({
      rootDir: config.storage.localStorageDir,
      baseUrl: config.siteBaseUrl,
      publicBaseUrl: config.storage.publicMediaBaseUrl,
      signingSecret: config.sessionSecret,
      allowedOrigins: allowedOrigins.size > 0 ? [...allowedOrigins] : undefined,
    });
  }

  return new R2StorageAdapter({
    endpoint: config.storage.endpoint,
    region: config.storage.region,
    accessKeyId: config.storage.accessKeyId,
    secretAccessKey: config.storage.secretAccessKey,
    privateBucket: config.storage.privateBucket,
    publicBucket: config.storage.publicBucket,
    publicBaseUrl: config.storage.publicMediaBaseUrl,
  });
}

function closeHttpServer(server: ServerType): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const closable = server as ServerType & {
      closeIdleConnections?: () => void;
    };
    closable.closeIdleConnections?.();
    server.close((err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
}

/**
 * Boots the full Shizuku server: validates config (including scrypt admin hash),
 * opens SQLite WAL, initializes storage adapter, mounts Hono app + daily maintenance scheduler,
 * and returns a graceful `close()` handle (stops scheduler -> closes HTTP -> closes SQLite).
 */
export async function startServer(options: StartServerOptions = {}): Promise<StartedServer> {
  const config = options.config ?? loadServerConfig(options.env ?? process.env, { cwd: options.cwd });
  const db = createDatabase(config.databasePath);
  const storage = createStorageFromConfig(config);
  const secretKeys = buildStorageSecretKeys({
    sessionSecret: config.sessionSecret,
    storageEncryptionKey: config.storageEncryptionKey,
  });
  const storageRegistry = new StorageRegistry({
    sqlite: db.sqlite,
    envAdapter: storage,
    secretKeys,
    createAdapter: (profile) =>
      createGuardedProfileAdapter(profile, { allowPrivate: config.storageAllowPrivateEndpoints }),
  });
  storageRegistry.reload();

  const app = createApp({
    sqlite: db.sqlite,
    storage,
    storageRegistry,
    storageProfiles: {
      allowPrivateEndpoints: config.storageAllowPrivateEndpoints,
      encryptionKey: config.storageEncryptionKey,
    },
    adminPasswordHash: config.adminPasswordHash,
    sessionSecret: config.sessionSecret,
    sessionTtlDays: config.sessionTtlDays,
    secureCookie: config.secureCookie,
    trustProxy: config.trustProxy,
    oauth: config.oauth,
    siteTitle: config.siteTitle,
    siteDescription: config.siteDescription,
    siteBaseUrl: config.siteBaseUrl,
    webDistDir: config.webDistDir,
    version: options.version ?? '0.1.0',
    logger: options.logger,
  });

  let maintenance: MaintenanceSchedulerHandle | null = null;
  if (options.enableMaintenanceScheduler !== false) {
    const logger = options.logger ?? console;
    maintenance = startDailyMaintenanceScheduler({
      sqlite: db.sqlite,
      storage: storageRegistry,
      initialDelayMs: options.maintenanceInitialDelayMs,
      intervalMs: options.maintenanceIntervalMs,
      logger,
      onError:
        options.onMaintenanceError ??
        ((err) => {
          const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
          logger.error(`[shizuku] Daily maintenance run failed: ${message}`);
        }),
    });
  }

  let httpServer: ServerType;
  let actualPort: number;
  try {
    const listenResult = await new Promise<{ server: ServerType; port: number }>(
      (resolve, reject) => {
        let settled = false;
        const srv = serve(
          {
            fetch: app.fetch,
            hostname: config.host,
            port: config.port,
          },
          (info: AddressInfo) => {
            if (!settled) {
              settled = true;
              resolve({ server: srv, port: info.port });
            }
          },
        );
        srv.once('error', (err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
      },
    );
    httpServer = listenResult.server;
    actualPort = listenResult.port;
  } catch (err) {
    maintenance?.stop();
    db.close();
    throw err;
  }

  let closingPromise: Promise<void> | null = null;
  const close = (): Promise<void> => {
    if (closingPromise !== null) {
      return closingPromise;
    }
    closingPromise = (async () => {
      maintenance?.stop();
      try {
        await closeHttpServer(httpServer);
      } finally {
        db.close();
      }
    })();
    return closingPromise;
  };

  return {
    config,
    host: config.host,
    port: actualPort,
    baseUrl: `http://${config.host}:${actualPort}`,
    db,
    storage,
    storageRegistry,
    maintenance,
    httpServer,
    close,
  };
}

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT_DIR = path.resolve(MODULE_DIR, '../../..');

function tryLoadLocalEnvFile(): void {
  if (process.env.SHIZUKU_SKIP_DOTENV === '1') {
    return;
  }
  const loadEnvFile = (process as NodeJS.Process & { loadEnvFile?: (filePath?: string) => void })
    .loadEnvFile;
  if (typeof loadEnvFile !== 'function') {
    return;
  }
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(REPO_ROOT_DIR, '.env'),
  ];
  for (const envPath of candidates) {
    if (existsSync(envPath)) {
      loadEnvFile(envPath);
      return;
    }
  }
}

async function main(): Promise<void> {
  tryLoadLocalEnvFile();
  const started = await startServer();

  console.log(
    `[shizuku] Server listening on ${started.baseUrl} (storage=${started.config.storage.mode})`,
  );

  let shuttingDown = false;
  const handleSignal = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[shizuku] Received ${signal}, shutting down gracefully...`);
    started
      .close()
      .then(() => {
        process.exit(0);
      })
      .catch((err) => {
        console.error('[shizuku] Error during graceful shutdown:', err);
        process.exit(1);
      });
  };

  process.once('SIGTERM', () => handleSignal('SIGTERM'));
  process.once('SIGINT', () => handleSignal('SIGINT'));
}

function resolveComparablePath(targetPath: string): string {
  try {
    return realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  resolveComparablePath(process.argv[1]) === resolveComparablePath(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main().catch((err) => {
    console.error('[shizuku] Failed to start server:', err);
    process.exit(1);
  });
}
