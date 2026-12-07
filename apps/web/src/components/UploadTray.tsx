import { Check, X } from 'lucide-react';
import { useEffect } from 'react';

import type { UploadItemStage } from '../lib/upload';
import type { UploadEntry, Uploads } from '../lib/use-uploads';
import { Icon } from './Icon';
import { dismissToast, notify } from './ui/toaster';

/** How far colour has risen. Stages are real steps of the upload, not a guessed percentage. */
const STAGES: Record<UploadItemStage, { readonly level: number; readonly label: string }> = {
  queued: { level: 0, label: '等待' },
  hashing: { level: 14, label: '核对' },
  uploading: { level: 46, label: '上传中' },
  completing: { level: 82, label: '收好中' },
  uploaded: { level: 100, label: '已收好' },
  deduplicated: { level: 100, label: '已经有了' },
  restored: { level: 100, label: '从回收站放回' },
  error: { level: 0, label: '没收进来' },
};

function isFinished(entry: UploadEntry): boolean {
  return STAGES[entry.stage].level === 100 || entry.stage === 'error';
}

export interface UploadTrayProps {
  readonly uploads: Uploads;
  readonly onSelect: (mediaIds: string[]) => void;
}

const UPLOAD_TOAST = 'uploads';

/** Incoming pictures: blue and white, with colour rising like water until they are in the library. */
export function UploadTray({ uploads, onSelect }: UploadTrayProps) {
  const { entries, retry, clear } = uploads;
  const finished = entries.filter(isFinished).length;
  // The same picture sent twice is one picture in the library
  const received = [...new Set(entries.flatMap((entry) => entry.mediaId ?? []))];
  const done = finished === entries.length;
  const thumbUrl = entries.find((entry) => entry.previewUrl)?.previewUrl ?? undefined;
  const receivedKey = received.join(',');

  useEffect(() => () => dismissToast(UPLOAD_TOAST), []);

  // The same progress, small and wherever the page is scrolled to
  useEffect(() => {
    if (entries.length === 0) {
      dismissToast(UPLOAD_TOAST);
      return;
    }
    const level = entries.reduce((sum, entry) => sum + STAGES[entry.stage].level, 0);
    notify(
      done
        ? {
            id: UPLOAD_TOAST,
            kind: received.length > 0 ? 'done' : 'error',
            message: received.length > 0 ? `收进来 ${received.length} 张` : '没收进来',
            thumbUrl,
            duration: 4000,
          }
        : {
            id: UPLOAD_TOAST,
            kind: 'busy',
            message: `正在收进来 ${finished} / ${entries.length}`,
            thumbUrl,
            progress: level / (entries.length * 100),
          },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done, entries, finished, receivedKey, thumbUrl]);

  if (entries.length === 0) {
    return null;
  }

  return (
    <section data-testid="upload-tray" aria-label="正在收进来的图" className="sz-tray">
      <header>
        <h2>
          {!done ? '正在收进来' : received.length > 0 ? `收进来 ${received.length} 张` : '没收进来'}
          {!done && (
            <i className="tabular-nums">
              {finished} / {entries.length}
            </i>
          )}
        </h2>
        {done && (
          <>
            {received.length > 0 && (
              <button
                type="button"
                onClick={() => onSelect(received)}
                data-testid="upload-select-batch"
                className="sz-btn"
                data-tone="quiet"
              >
                选中这批
              </button>
            )}
            <button
              type="button"
              onClick={clear}
              aria-label="收起"
              data-testid="upload-tray-clear"
              className="sz-icon-btn"
            >
              <Icon icon={X} />
            </button>
          </>
        )}
      </header>
      <ul data-testid="upload-queue-list">
        {entries.map((entry) => {
          const { level, label } = STAGES[entry.stage];
          return (
            <li
              key={entry.id}
              data-testid="upload-queue-item"
              data-upload-status={entry.stage}
              style={{ '--level': `${level}%` } as React.CSSProperties}
            >
              <div className="sz-print sz-cyan">
                {entry.previewUrl ? (
                  <>
                    <img src={entry.previewUrl} alt="" className="sz-mono" />
                    <img src={entry.previewUrl} alt={entry.fileName} className="sz-water" />
                  </>
                ) : (
                  <span className="sz-no-preview">{entry.fileName}</span>
                )}
                <span className="sz-notch">
                  {level === 100 && <Check size={14} strokeWidth={2} />}
                  {label}
                </span>
              </div>
              {entry.stage === 'error' && (
                <p role="alert">
                  {entry.rejected ?? (
                    <button
                      type="button"
                      onClick={() => retry(entry)}
                      data-testid="upload-retry"
                    >
                      没传上去，点这里重试
                    </button>
                  )}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
