#!/usr/bin/env node
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readdir, rename, stat, unlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const DEFAULT_DATABASE_PATH = '/app/data/shizuku.db';
export const DEFAULT_BACKUP_DIR = '/app/data/backups';
export const DEFAULT_BACKUP_RETENTION_DAYS = 14;
export const MAX_BACKUP_RETENTION_DAYS = 3650;
export const BACKUP_FILE_PATTERN = /^shizuku-\d{8}-\d{6}(?:-\d{3})?(?:-\d+)?Z\.db$/;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const SQLITE_BUSY_TIMEOUT_MS = 5000;

let cachedBetterSqlite3 = null;

function loadBetterSqlite3() {
  if (cachedBetterSqlite3 === null) {
    const serverPkgUrl = new URL('../apps/server/package.json', import.meta.url);
    const requireFromServer = createRequire(serverPkgUrl);
    cachedBetterSqlite3 = requireFromServer('better-sqlite3');
  }
  return cachedBetterSqlite3;
}

function readTrimmed(env, key) {
  const value = env[key];
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseRetentionDays(raw) {
  if (raw === undefined) {
    return DEFAULT_BACKUP_RETENTION_DAYS;
  }
  if (typeof raw === 'number') {
    if (
      !Number.isSafeInteger(raw) ||
      raw < 1 ||
      raw > MAX_BACKUP_RETENTION_DAYS
    ) {
      throw new Error(
        `BACKUP_RETENTION_DAYS must be an integer between 1 and ${MAX_BACKUP_RETENTION_DAYS}`,
      );
    }
    return raw;
  }
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    throw new Error(
      `BACKUP_RETENTION_DAYS must be an integer between 1 and ${MAX_BACKUP_RETENTION_DAYS}`,
    );
  }
  const parsed = Number(raw.trim());
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < 1 ||
    parsed > MAX_BACKUP_RETENTION_DAYS
  ) {
    throw new Error(
      `BACKUP_RETENTION_DAYS must be an integer between 1 and ${MAX_BACKUP_RETENTION_DAYS}`,
    );
  }
  return parsed;
}

function resolveFilePath(rawPath, cwd) {
  return path.isAbsolute(rawPath) ? rawPath : path.resolve(cwd, rawPath);
}

/**
 * Parses and validates backup environment variables at the CLI boundary.
 */
export function resolveBackupConfig(env = process.env, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const rawDatabasePath = readTrimmed(env, 'DATABASE_PATH') ?? DEFAULT_DATABASE_PATH;
  if (rawDatabasePath === ':memory:' || rawDatabasePath.startsWith('file:')) {
    throw new Error('DATABASE_PATH must point to a concrete SQLite file path for backups');
  }

  const rawBackupDir =
    readTrimmed(env, 'BACKUP_DIR') ?? path.join(path.dirname(rawDatabasePath), 'backups');
  const retentionDays = parseRetentionDays(readTrimmed(env, 'BACKUP_RETENTION_DAYS'));

  return {
    databasePath: resolveFilePath(rawDatabasePath, cwd),
    backupDir: resolveFilePath(rawBackupDir, cwd),
    retentionDays,
  };
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function pad3(value) {
  return String(value).padStart(3, '0');
}

export function formatBackupTimestamp(date) {
  const year = date.getUTCFullYear();
  const month = pad2(date.getUTCMonth() + 1);
  const day = pad2(date.getUTCDate());
  const hour = pad2(date.getUTCHours());
  const minute = pad2(date.getUTCMinutes());
  const second = pad2(date.getUTCSeconds());
  return `${year}${month}${day}-${hour}${minute}${second}`;
}

function resolveUniqueBackupPath(backupDir, date) {
  const baseStamp = formatBackupTimestamp(date);
  const primary = path.join(backupDir, `shizuku-${baseStamp}Z.db`);
  if (!existsSync(primary)) {
    return primary;
  }

  const millisStamp = `${baseStamp}-${pad3(date.getUTCMilliseconds())}`;
  const withMillis = path.join(backupDir, `shizuku-${millisStamp}Z.db`);
  if (!existsSync(withMillis)) {
    return withMillis;
  }

  for (let counter = 1; counter <= 10_000; counter += 1) {
    const candidate = path.join(backupDir, `shizuku-${millisStamp}-${counter}Z.db`);
    if (!existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error('Unable to allocate a unique backup filename');
}

/**
 * Deletes managed Shizuku backup files older than `retentionDays`,
 * leaving unrelated files and the newly written backup untouched.
 */
export async function pruneExpiredBackups(options) {
  const { backupDir, retentionDays, nowMs, preservePath, databasePath } = options;
  const parsedRetention = parseRetentionDays(retentionDays);
  const cutoffMs = nowMs - parsedRetention * MS_PER_DAY;
  const protectedPaths = new Set();
  if (preservePath) {
    protectedPaths.add(resolveComparablePath(preservePath));
  }
  if (databasePath) {
    protectedPaths.add(resolveComparablePath(databasePath));
  }

  const entries = await readdir(backupDir, { withFileTypes: true });
  const deletedFiles = [];

  for (const entry of entries) {
    if (!entry.isFile() || !BACKUP_FILE_PATTERN.test(entry.name)) {
      continue;
    }
    const fullPath = path.resolve(backupDir, entry.name);
    if (protectedPaths.has(resolveComparablePath(fullPath))) {
      continue;
    }
    const fileStat = await stat(fullPath);
    if (fileStat.mtimeMs < cutoffMs) {
      await unlink(fullPath);
      deletedFiles.push(fullPath);
    }
  }

  deletedFiles.sort();
  return deletedFiles;
}

/**
 * Performs a WAL-safe online SQLite backup via better-sqlite3's `.backup()` API,
 * writes atomically via a temporary file + rename, and prunes expired backups.
 */
export async function backupSqliteDatabase(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const rawDatabasePath = options.databasePath ?? DEFAULT_DATABASE_PATH;
  if (
    typeof rawDatabasePath !== 'string' ||
    rawDatabasePath.trim().length === 0 ||
    rawDatabasePath.trim() === ':memory:' ||
    rawDatabasePath.trim().startsWith('file:')
  ) {
    throw new Error('databasePath must point to a concrete SQLite file path');
  }

  const rawBackupDir =
    options.backupDir ?? path.join(path.dirname(rawDatabasePath.trim()), 'backups');
  if (typeof rawBackupDir !== 'string' || rawBackupDir.trim().length === 0) {
    throw new Error('backupDir must be a non-empty directory path');
  }

  const databasePath = resolveFilePath(rawDatabasePath.trim(), cwd);
  const backupDir = resolveFilePath(rawBackupDir.trim(), cwd);
  const retentionDays = parseRetentionDays(options.retentionDays);
  const now = options.now ?? (() => new Date());

  let sourceStat;
  try {
    sourceStat = await stat(databasePath);
  } catch {
    throw new Error(`SQLite source database not found: ${databasePath}`);
  }
  if (!sourceStat.isFile()) {
    throw new Error(`SQLite source path is not a file: ${databasePath}`);
  }

  await mkdir(backupDir, { recursive: true });

  const timestamp = now();
  const backupPath = resolveUniqueBackupPath(backupDir, timestamp);
  const tempPath = path.join(backupDir, `.${path.basename(backupPath)}.${process.pid}.tmp`);

  const Database = loadBetterSqlite3();
  const sourceDb = new Database(databasePath, {
    fileMustExist: true,
    timeout: SQLITE_BUSY_TIMEOUT_MS,
  });

  try {
    await sourceDb.backup(tempPath);
  } catch (err) {
    try {
      await unlink(tempPath);
    } catch {
      // Ignore cleanup errors when the temporary file was never created.
    }
    throw err;
  } finally {
    if (sourceDb.open) {
      sourceDb.close();
    }
  }

  try {
    await rename(tempPath, backupPath);
  } catch (err) {
    try {
      await unlink(tempPath);
    } catch {
      // Ignore cleanup errors if rename partially failed.
    }
    throw err;
  }

  const backupStat = await stat(backupPath);
  const deletedFiles = await pruneExpiredBackups({
    backupDir,
    retentionDays,
    nowMs: timestamp.getTime(),
    preservePath: backupPath,
    databasePath,
  });

  return {
    databasePath,
    backupPath,
    sizeBytes: backupStat.size,
    deletedFiles,
    retentionDays,
    createdAt: timestamp.toISOString(),
  };
}

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT_DIR = path.resolve(SCRIPT_DIR, '..');

function tryLoadLocalEnvFile() {
  if (process.env.SHIZUKU_SKIP_DOTENV === '1') {
    return;
  }
  const loadEnvFile = process.loadEnvFile;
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

function resolveComparablePath(targetPath) {
  try {
    return realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

async function main() {
  tryLoadLocalEnvFile();
  const config = resolveBackupConfig(process.env);
  const result = await backupSqliteDatabase(config);
  console.log(
    `[backup:db] OK - wrote ${result.backupPath} (${result.sizeBytes} bytes), pruned ${result.deletedFiles.length} expired backup(s) (retention=${result.retentionDays}d).`,
  );
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  resolveComparablePath(process.argv[1]) === resolveComparablePath(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[backup:db] FAIL - ${message}`);
    process.exit(1);
  });
}
