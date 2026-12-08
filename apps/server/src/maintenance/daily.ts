import { TRASH_RETENTION_DAYS } from '@shizuku/shared';

import { purgeExpiredSessions } from '../auth/session.js';
import type { SqliteClient } from '../db/connection.js';
import {
  permanentlyDeleteMediaRecord,
  type MediaStorageKeysRow,
} from '../media/service.js';
import type { StorageRouter } from '../storage/registry.js';
import { reconcileStalePublicObjects } from '../storage/sync.js';

const MS_PER_DAY = 86_400_000;
const PURGE_BATCH_SIZE = 100;
const DEFAULT_INITIAL_DELAY_MS = 60_000;
const DEFAULT_INTERVAL_MS = MS_PER_DAY;

export interface DailyMaintenanceDeps {
  readonly sqlite: SqliteClient;
  readonly storage: StorageRouter;
  readonly now?: () => number;
  readonly trashRetentionDays?: number;
}

export interface DailyMaintenanceReport {
  readonly purgedTrashCount: number;
  readonly purgedUploadsCount: number;
  readonly purgedSessionsCount: number;
  readonly reconciledPublicCount: number;
  readonly failedTrashMediaIds: readonly string[];
  readonly failedUploadIds: readonly string[];
  readonly failedReconcileIds: readonly string[];
}

export interface MaintenanceSchedulerHandle {
  stop(): void;
  runNow(): Promise<DailyMaintenanceReport>;
}

/**
 * Executes all three daily maintenance tasks deterministically using an injectable clock:
 * 1. Permanently purges trash media older than `trashRetentionDays` (storage first, then DB + FTS).
 * 2. Purges expired `uploads` sessions and their orphan `staging/<uploadId>` private objects.
 * 3. Reconciles dirty `public_synced = 1` rows that are no longer effectively public, plus expired sessions.
 */
export async function runDailyMaintenance(
  deps: DailyMaintenanceDeps,
): Promise<DailyMaintenanceReport> {
  const nowMs = deps.now ? deps.now() : Date.now();
  const retentionDays = deps.trashRetentionDays ?? TRASH_RETENTION_DAYS;
  const trashCutoffMs = nowMs - retentionDays * MS_PER_DAY;

  let purgedTrashCount = 0;
  const failedTrashMediaIds: string[] = [];
  let cursorDeletedAt = -1;
  let cursorId = '';

  while (true) {
    const expiredTrash = deps.sqlite
      .prepare<[number, number, number, string, number], MediaStorageKeysRow & { readonly deleted_at: number }>(
        `SELECT id, original_key, display_key, thumb_key, poster_key, storage_profile_id, deleted_at
         FROM media
         WHERE deleted_at IS NOT NULL
           AND deleted_at <= ?
           AND (deleted_at > ? OR (deleted_at = ? AND id > ?))
         ORDER BY deleted_at ASC, id ASC
         LIMIT ?`,
      )
      .all(trashCutoffMs, cursorDeletedAt, cursorDeletedAt, cursorId, PURGE_BATCH_SIZE);

    if (expiredTrash.length === 0) {
      break;
    }

    for (const row of expiredTrash) {
      cursorDeletedAt = row.deleted_at;
      cursorId = row.id;
      try {
        await permanentlyDeleteMediaRecord(deps.sqlite, deps.storage, row);
        purgedTrashCount += 1;
      } catch {
        failedTrashMediaIds.push(row.id);
      }
    }
  }

  let purgedUploadsCount = 0;
  const failedUploadIds: string[] = [];
  const expiredUploads = deps.sqlite
    .prepare<[number], { readonly id: string; readonly storage_profile_id: string | null }>(
      'SELECT id, storage_profile_id FROM uploads WHERE expires_at <= ? ORDER BY expires_at ASC, id ASC',
    )
    .all(nowMs);

  for (const upload of expiredUploads) {
    try {
      await deps.storage
        .forProfile(upload.storage_profile_id)
        .deleteObject('private', `staging/${upload.id}`);
      deps.sqlite.prepare('DELETE FROM uploads WHERE id = ?').run(upload.id);
      purgedUploadsCount += 1;
    } catch {
      failedUploadIds.push(upload.id);
    }
  }

  const purgedSessionsCount = purgeExpiredSessions(deps.sqlite, nowMs);
  const reconcileResult = await reconcileStalePublicObjects(deps.sqlite, deps.storage);

  return {
    purgedTrashCount,
    purgedUploadsCount,
    purgedSessionsCount,
    reconciledPublicCount: reconcileResult.reconciled,
    failedTrashMediaIds,
    failedUploadIds,
    failedReconcileIds: reconcileResult.failedIds,
  };
}

export interface DailyMaintenanceSchedulerConfig extends DailyMaintenanceDeps {
  readonly initialDelayMs?: number;
  readonly intervalMs?: number;
  readonly logger?: Pick<Console, 'error'>;
  readonly onReport?: (report: DailyMaintenanceReport) => void;
  readonly onError?: (err: unknown) => void;
}

export function hasMaintenanceFailures(report: DailyMaintenanceReport): boolean {
  return (
    report.failedTrashMediaIds.length > 0 ||
    report.failedUploadIds.length > 0 ||
    report.failedReconcileIds.length > 0
  );
}

export function formatMaintenanceFailureSummary(report: DailyMaintenanceReport): string {
  const parts: string[] = [];
  if (report.failedTrashMediaIds.length > 0) {
    parts.push(
      `failedTrashMediaIds(${report.failedTrashMediaIds.length})=[${report.failedTrashMediaIds.join(',')}]`,
    );
  }
  if (report.failedUploadIds.length > 0) {
    parts.push(
      `failedUploadIds(${report.failedUploadIds.length})=[${report.failedUploadIds.join(',')}]`,
    );
  }
  if (report.failedReconcileIds.length > 0) {
    parts.push(
      `failedReconcileIds(${report.failedReconcileIds.length})=[${report.failedReconcileIds.join(',')}]`,
    );
  }
  return `[shizuku] Daily maintenance completed with partial failures: ${parts.join(' ')}`;
}

export function startDailyMaintenanceScheduler(
  config: DailyMaintenanceSchedulerConfig,
): MaintenanceSchedulerHandle {
  const initialDelayMs = config.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS;
  const intervalMs = config.intervalMs ?? DEFAULT_INTERVAL_MS;
  const logger: Pick<Console, 'error'> = config.logger ?? console;
  let stopped = false;
  let inFlight: Promise<DailyMaintenanceReport> | null = null;
  let initialTimer: ReturnType<typeof setTimeout> | null = null;
  let recurringTimer: ReturnType<typeof setInterval> | null = null;

  const runSafely = (): Promise<DailyMaintenanceReport> => {
    if (inFlight !== null) {
      return inFlight;
    }
    inFlight = runDailyMaintenance(config)
      .then((report) => {
        config.onReport?.(report);
        if (hasMaintenanceFailures(report)) {
          logger.error(formatMaintenanceFailureSummary(report));
        }
        return report;
      })
      .catch((err) => {
        if (config.onError) {
          config.onError(err);
        } else {
          const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
          logger.error(`[shizuku] Daily maintenance run failed: ${message}`);
        }
        throw err;
      })
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };

  initialTimer = setTimeout(() => {
    if (stopped) {
      return;
    }
    void runSafely().catch(() => undefined);
    recurringTimer = setInterval(() => {
      if (stopped) {
        return;
      }
      void runSafely().catch(() => undefined);
    }, intervalMs);
    recurringTimer.unref?.();
  }, initialDelayMs);
  initialTimer.unref?.();

  return {
    stop() {
      stopped = true;
      if (initialTimer !== null) {
        clearTimeout(initialTimer);
        initialTimer = null;
      }
      if (recurringTimer !== null) {
        clearInterval(recurringTimer);
        recurringTimer = null;
      }
    },
    runNow() {
      return runSafely();
    },
  };
}
