import { mkdirSync } from 'node:fs';
import path from 'node:path';

import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';

import { runMigrations } from './migrate.js';
import { schema } from './schema.js';

export type SqliteClient = Database.Database;
export type ShizukuDb = BetterSQLite3Database<typeof schema>;

export interface DatabaseHandle {
  readonly path: string;
  readonly sqlite: SqliteClient;
  readonly db: ShizukuDb;
  close(): void;
}

export interface CreateDatabaseOptions {
  readonly runMigrations?: boolean;
}

export function applySqlitePragmas(sqlite: SqliteClient): void {
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('temp_store = MEMORY');
  sqlite.pragma('cache_size = -16000');
}

/**
 * Opens a SQLite database (file path or ':memory:'), applies VPS-tuned WAL PRAGMAs,
 * initializes Drizzle ORM, and optionally runs idempotent schema migrations.
 */
export function createDatabase(
  dbPath: string,
  options: CreateDatabaseOptions = {},
): DatabaseHandle {
  if (dbPath !== ':memory:' && !dbPath.startsWith('file:')) {
    const dir = path.dirname(path.resolve(dbPath));
    mkdirSync(dir, { recursive: true });
  }

  const sqlite = new Database(dbPath);
  applySqlitePragmas(sqlite);

  if (options.runMigrations !== false) {
    runMigrations(sqlite);
  }

  const db = drizzle(sqlite, { schema });

  return {
    path: dbPath,
    sqlite,
    db,
    close() {
      if (sqlite.open) {
        sqlite.close();
      }
    },
  };
}
