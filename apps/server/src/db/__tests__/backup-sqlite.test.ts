import { execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmdirSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { createDatabase, media } from '../index.js';
import {
  BACKUP_FILE_PATTERN,
  DEFAULT_BACKUP_DIR,
  DEFAULT_BACKUP_RETENTION_DAYS,
  DEFAULT_DATABASE_PATH,
  backupSqliteDatabase,
  resolveBackupConfig,
  // @ts-expect-error ESM script without .d.ts declarations
} from '../../../../../scripts/backup-sqlite.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const BACKUP_SCRIPT_PATH = path.join(REPO_ROOT, 'scripts/backup-sqlite.mjs');

const tempDirs: string[] = [];

function removeDirectoryContents(dir: string): void {
  if (!existsSync(dir)) {
    return;
  }
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      removeDirectoryContents(entryPath);
      rmdirSync(entryPath);
    } else {
      unlinkSync(entryPath);
    }
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir || !existsSync(dir)) {
      continue;
    }
    removeDirectoryContents(dir);
    rmdirSync(dir);
  }
});

function createTempWorkspace(): {
  readonly rootDir: string;
  readonly dbPath: string;
  readonly backupDir: string;
} {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), 'shizuku-backup-test-'));
  tempDirs.push(rootDir);
  return {
    rootDir,
    dbPath: path.join(rootDir, 'shizuku.db'),
    backupDir: path.join(rootDir, 'backups'),
  };
}

describe('scripts/backup-sqlite.mjs WAL-safe online backup and retention', () => {
  it('resolves documented container defaults and rejects invalid boundary inputs', () => {
    const defaults = resolveBackupConfig({}, { cwd: '/tmp' });
    expect(defaults).toEqual({
      databasePath: DEFAULT_DATABASE_PATH,
      backupDir: DEFAULT_BACKUP_DIR,
      retentionDays: DEFAULT_BACKUP_RETENTION_DAYS,
    });
    expect(defaults.databasePath).toBe('/app/data/shizuku.db');
    expect(defaults.backupDir).toBe('/app/data/backups');
    expect(defaults.retentionDays).toBe(14);

    const custom = resolveBackupConfig(
      {
        DATABASE_PATH: './data/custom.db',
        BACKUP_DIR: './data/custom-backups',
        BACKUP_RETENTION_DAYS: '7',
      },
      { cwd: '/srv/shizuku' },
    );
    expect(custom).toEqual({
      databasePath: '/srv/shizuku/data/custom.db',
      backupDir: '/srv/shizuku/data/custom-backups',
      retentionDays: 7,
    });

    const derivedFromDbDir = resolveBackupConfig(
      {
        DATABASE_PATH: './data/shizuku.db',
      },
      { cwd: '/srv/shizuku' },
    );
    expect(derivedFromDbDir).toEqual({
      databasePath: '/srv/shizuku/data/shizuku.db',
      backupDir: '/srv/shizuku/data/backups',
      retentionDays: 14,
    });

    expect(() => resolveBackupConfig({ DATABASE_PATH: ':memory:' })).toThrow(/SQLite file path/i);
    expect(() => resolveBackupConfig({ BACKUP_RETENTION_DAYS: '0' })).toThrow(
      /BACKUP_RETENTION_DAYS/,
    );
    expect(() => resolveBackupConfig({ BACKUP_RETENTION_DAYS: '-5' })).toThrow(
      /BACKUP_RETENTION_DAYS/,
    );
    expect(() => resolveBackupConfig({ BACKUP_RETENTION_DAYS: 'abc' })).toThrow(
      /BACKUP_RETENTION_DAYS/,
    );
  });

  it('captures uncommitted-checkpoint WAL writes consistently while the source DB stays open', async () => {
    const { dbPath, backupDir } = createTempWorkspace();
    const handle = createDatabase(dbPath);

    try {
      // Force subsequent committed writes to stay in the -wal journal rather than checkpointing.
      handle.sqlite.pragma('wal_autocheckpoint = 0');

      const nowMs = Date.UTC(2026, 11, 4, 3, 0, 0);
      handle.db
        .insert(media)
        .values({
          id: '01JBACKUPWAL00000000000001',
          sha256: 'a'.repeat(64),
          mediaType: 'image',
          title: '蓝白显色海景插画',
          note: '仅存在于 WAL 未 checkpoint 的私密记录',
          ocrText: '雫图库在线备份验证',
          ocrStatus: 'done',
          mimeType: 'image/webp',
          width: 1920,
          height: 1080,
          sizeBytes: 245760,
          originalKey: 'private/orig/01.webp',
          displayKey: 'private/display/01.webp',
          thumbKey: 'private/thumb/01.webp',
          thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
          visibility: 'private',
          createdAt: nowMs,
          updatedAt: nowMs,
        })
        .run();

      const walPath = `${dbPath}-wal`;
      expect(existsSync(walPath)).toBe(true);
      expect(statSync(walPath).size).toBeGreaterThan(0);

      const result = await backupSqliteDatabase({
        databasePath: dbPath,
        backupDir,
        retentionDays: 14,
        now: () => new Date(nowMs),
      });

      expect(path.basename(result.backupPath)).toBe('shizuku-20261204-030000Z.db');
      expect(BACKUP_FILE_PATTERN.test(path.basename(result.backupPath))).toBe(true);
      expect(result.sizeBytes).toBeGreaterThan(0);
      expect(result.deletedFiles).toEqual([]);

      // No stale temporary files should remain in backupDir.
      const backupEntries = readdirSync(backupDir);
      expect(backupEntries).toEqual(['shizuku-20261204-030000Z.db']);

      // Open the standalone backup without any companion -wal/-shm files and verify integrity + data.
      const restored = new Database(result.backupPath, { readonly: true, fileMustExist: true });
      try {
        const integrity = restored.pragma('integrity_check', { simple: true });
        expect(integrity).toBe('ok');

        const row = restored
          .prepare<
            [string],
            { readonly id: string; readonly title: string; readonly ocr_text: string }
          >('SELECT id, title, ocr_text FROM media WHERE id = ?')
          .get('01JBACKUPWAL00000000000001');
        expect(row).toEqual({
          id: '01JBACKUPWAL00000000000001',
          title: '蓝白显色海景插画',
          ocr_text: '雫图库在线备份验证',
        });
      } finally {
        restored.close();
      }
    } finally {
      handle.close();
    }
  });

  it('prunes only expired managed backups while keeping recent backups and unrelated files', async () => {
    const { dbPath, backupDir } = createTempWorkspace();
    const handle = createDatabase(dbPath);
    handle.close();

    mkdirSync(backupDir, { recursive: true });

    const nowDate = new Date('2026-12-20T03:00:00.000Z');
    const nowMs = nowDate.getTime();
    const dayMs = 24 * 60 * 60 * 1000;

    const expiredOld = path.join(backupDir, 'shizuku-20261120-030000Z.db');
    const expiredBorder = path.join(backupDir, 'shizuku-20261205-030000Z.db');
    const recentKeep = path.join(backupDir, 'shizuku-20261207-030000Z.db');
    const unrelatedOld = path.join(backupDir, 'manual-keep.db');

    for (const filePath of [expiredOld, expiredBorder, recentKeep, unrelatedOld]) {
      writeFileSync(filePath, 'placeholder');
    }

    const setAgeDays = (filePath: string, daysAgo: number): void => {
      const ts = new Date(nowMs - daysAgo * dayMs);
      utimesSync(filePath, ts, ts);
    };

    setAgeDays(expiredOld, 30);
    setAgeDays(expiredBorder, 15);
    setAgeDays(recentKeep, 13);
    setAgeDays(unrelatedOld, 45);

    const result = await backupSqliteDatabase({
      databasePath: dbPath,
      backupDir,
      retentionDays: 14,
      now: () => nowDate,
    });

    expect(result.deletedFiles).toEqual([expiredOld, expiredBorder].sort());
    expect(existsSync(expiredOld)).toBe(false);
    expect(existsSync(expiredBorder)).toBe(false);
    expect(existsSync(recentKeep)).toBe(true);
    expect(existsSync(unrelatedOld)).toBe(true);
    expect(existsSync(result.backupPath)).toBe(true);
  });

  it('never deletes the active source database during pruning even when it lives in backupDir with an expired timestamp', async () => {
    const { backupDir } = createTempWorkspace();
    mkdirSync(backupDir, { recursive: true });

    const activeBackupAsDb = path.join(backupDir, 'shizuku-20261001-000000Z.db');
    const expiredSibling = path.join(backupDir, 'shizuku-20261002-000000Z.db');

    const handle = createDatabase(activeBackupAsDb);
    handle.close();
    writeFileSync(expiredSibling, 'expired-placeholder');

    const nowDate = new Date('2026-12-20T03:00:00.000Z');
    const dayMs = 24 * 60 * 60 * 1000;
    const oldTs = new Date(nowDate.getTime() - 30 * dayMs);
    utimesSync(activeBackupAsDb, oldTs, oldTs);
    utimesSync(expiredSibling, oldTs, oldTs);

    const result = await backupSqliteDatabase({
      databasePath: activeBackupAsDb,
      backupDir,
      retentionDays: 14,
      now: () => nowDate,
    });

    expect(result.deletedFiles).toEqual([expiredSibling]);
    expect(existsSync(activeBackupAsDb)).toBe(true);
    expect(existsSync(expiredSibling)).toBe(false);
    expect(existsSync(result.backupPath)).toBe(true);
  });

  it('avoids overwriting same-second backups and fails cleanly when the source DB is missing', async () => {
    const { dbPath, backupDir } = createTempWorkspace();

    await expect(
      backupSqliteDatabase({
        databasePath: dbPath,
        backupDir,
        retentionDays: 14,
      }),
    ).rejects.toThrow(/source database not found/i);
    expect(existsSync(dbPath)).toBe(false);

    const handle = createDatabase(dbPath);
    handle.close();

    const fixedNow = () => new Date('2026-12-04T03:00:00.250Z');
    const first = await backupSqliteDatabase({
      databasePath: dbPath,
      backupDir,
      retentionDays: 14,
      now: fixedNow,
    });
    const second = await backupSqliteDatabase({
      databasePath: dbPath,
      backupDir,
      retentionDays: 14,
      now: fixedNow,
    });

    expect(path.basename(first.backupPath)).toBe('shizuku-20261204-030000Z.db');
    expect(path.basename(second.backupPath)).toBe('shizuku-20261204-030000-250Z.db');
    expect(existsSync(first.backupPath)).toBe(true);
    expect(existsSync(second.backupPath)).toBe(true);
  });

  it('defaults BACKUP_DIR to <dirname(DATABASE_PATH)>/backups when only DATABASE_PATH is set', async () => {
    const { dbPath } = createTempWorkspace();
    const expectedBackupDir = path.join(path.dirname(dbPath), 'backups');
    const handle = createDatabase(dbPath);
    handle.close();

    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      SHIZUKU_SKIP_DOTENV: '1',
      DATABASE_PATH: dbPath,
    };
    delete childEnv.BACKUP_DIR;
    delete childEnv.BACKUP_RETENTION_DAYS;

    const { stdout } = await execFileAsync(process.execPath, [BACKUP_SCRIPT_PATH], {
      cwd: REPO_ROOT,
      env: childEnv,
    });

    expect(stdout).toContain('[backup:db] OK');
    expect(existsSync(expectedBackupDir)).toBe(true);
    const files = readdirSync(expectedBackupDir);
    expect(files).toHaveLength(1);
    expect(BACKUP_FILE_PATTERN.test(files[0] ?? '')).toBe(true);
  });

  it('executes end-to-end as a CLI script using environment variables', async () => {
    const { dbPath, backupDir } = createTempWorkspace();
    const handle = createDatabase(dbPath);
    handle.close();

    const { stdout } = await execFileAsync(process.execPath, [BACKUP_SCRIPT_PATH], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        SHIZUKU_SKIP_DOTENV: '1',
        DATABASE_PATH: dbPath,
        BACKUP_DIR: backupDir,
        BACKUP_RETENTION_DAYS: '14',
      },
    });

    expect(stdout).toContain('[backup:db] OK');
    const files = readdirSync(backupDir);
    expect(files).toHaveLength(1);
    expect(BACKUP_FILE_PATTERN.test(files[0] ?? '')).toBe(true);
  });
});
