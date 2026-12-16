import type { StorageCheckStatus, StorageTestResult } from '@shizuku/shared';
import { Check, CircleAlert, Minus, X } from 'kubai-icons-react/line';

import {
  STORAGE_CHECK_LABELS,
  STORAGE_CHECK_ORDER,
  STORAGE_REASON_COPY,
} from '../../lib/storage-copy';
import { Icon } from '../Icon';

const STATUS_ICON = { pass: Check, warn: CircleAlert, fail: X, skipped: Minus } as const;
const STATUS_WORD: Record<StorageCheckStatus, string> = {
  pass: '通过',
  warn: '提醒',
  fail: '没通过',
  skipped: '跳过',
};

export interface StorageTestReportProps {
  /** Null before anything has been tested: every check waits in outline. */
  readonly result: StorageTestResult | null;
  readonly testing: boolean;
  /** Said while there is nothing to report yet. */
  readonly idleHint?: string;
  readonly testId?: string;
}

/**
 * The seven checks as a row of pills that fill in once the server answers, and under them the
 * reasons worth reading. A warning (no CORS) is told plainly but never coloured as a failure.
 */
export function StorageTestReport({ result, testing, idleHint, testId }: StorageTestReportProps) {
  const byId = new Map(result?.checks.map((check) => [check.id, check]));
  const notes = result?.checks.filter((check) => check.status !== 'pass' && check.reason) ?? [];
  return (
    <div
      className="sz-probe"
      data-testid={testId}
      data-state={testing ? 'testing' : result ? (result.ok ? 'ok' : 'failed') : 'idle'}
      aria-busy={testing}
    >
      <ul className="sz-probe-checks" aria-label="连通检查">
        {STORAGE_CHECK_ORDER.map((id) => {
          const check = testing ? undefined : byId.get(id);
          const status = check?.status;
          return (
            <li
              key={id}
              className="sz-probe-check"
              data-check={id}
              data-status={status ?? 'idle'}
              aria-label={status ? `${STORAGE_CHECK_LABELS[id]}：${STATUS_WORD[status]}` : undefined}
            >
              {status ? <Icon icon={STATUS_ICON[status]} /> : <i aria-hidden="true" />}
              {STORAGE_CHECK_LABELS[id]}
            </li>
          );
        })}
      </ul>
      <div className="sz-probe-notes" role="status">
        {testing ? (
          <p>正在逐项测试，通常几秒钟…</p>
        ) : notes.length > 0 ? (
          notes.map((check) => (
            <p key={check.id} data-status={check.status} data-reason={check.reason}>
              <b>{STORAGE_CHECK_LABELS[check.id]}</b>
              {STORAGE_REASON_COPY[check.reason ?? 'UNKNOWN']}
            </p>
          ))
        ) : result ? (
          <p data-status="pass">
            全部通过，用时 <span className="tabular-nums">{result.durationMs}</span> ms
          </p>
        ) : (
          idleHint && <p>{idleHint}</p>
        )}
      </div>
    </div>
  );
}
