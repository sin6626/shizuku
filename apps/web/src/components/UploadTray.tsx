import { Check, ChevronDown, CircleAlert, ImageIcon, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';

import { springOrFade, SPRINGS, useReducedMotionFlag } from '../lib/motion';
import type { UploadItemStage } from '../lib/upload';
import type { UploadEntry, Uploads } from '../lib/use-uploads';
import { Icon } from './Icon';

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

/** A clean batch folds itself away after this long, unless a hand or the keyboard is on it. */
const AUTO_CLOSE_MS = 5000;

function isFinished(entry: UploadEntry): boolean {
  return STAGES[entry.stage].level === 100 || entry.stage === 'error';
}

function MiniPrint({ entry }: { readonly entry: UploadEntry }) {
  return (
    <span
      className="sz-dock-print sz-cyan"
      style={{ '--level': `${STAGES[entry.stage].level}%` } as React.CSSProperties}
    >
      {entry.previewUrl ? (
        <>
          <img src={entry.previewUrl} alt="" className="sz-mono" />
          <img src={entry.previewUrl} alt="" className="sz-water" />
        </>
      ) : (
        <Icon icon={ImageIcon} />
      )}
    </span>
  );
}

export interface UploadTrayProps {
  readonly uploads: Uploads;
  readonly onSelect?: (mediaIds: string[]) => void;
}

/**
 * The one place an upload speaks: a small card in the corner that follows you across the library.
 * The picture in it fills with colour as it goes up; the list opens on demand (or by itself when
 * something failed), and a clean batch folds away once the new pictures are on the wall.
 */
export function UploadTray({ uploads, onSelect }: UploadTrayProps) {
  const reduced = useReducedMotionFlag();
  const { entries, retry, clear } = uploads;
  const [open, setOpen] = useState(false);
  const [held, setHeld] = useState(false);

  const total = entries.length;
  const finished = entries.filter(isFinished).length;
  // The same picture sent twice is one picture in the library
  const received = [...new Set(entries.flatMap((entry) => entry.mediaId ?? []))];
  const failed = entries.filter((entry) => entry.stage === 'error').length;
  const done = total > 0 && finished === total;
  const level =
    total > 0
      ? entries.reduce((sum, entry) => sum + (isFinished(entry) ? 100 : STAGES[entry.stage].level), 0) /
        total
      : 0;
  // Entries are newest first and go up oldest first: the one on its way is the last unfinished
  const current = [...entries].reverse().find((entry) => !isFinished(entry)) ?? entries[0];

  useEffect(() => {
    if (failed > 0) {
      setOpen(true);
    }
  }, [failed]);

  useEffect(() => {
    if (total === 0) {
      setOpen(false);
      setHeld(false);
    }
  }, [total]);

  useEffect(() => {
    if (!done || failed > 0 || held || open) {
      return;
    }
    const timer = window.setTimeout(clear, AUTO_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [clear, done, failed, held, open]);

  return (
    <div className="sz-dock-slot">
      <AnimatePresence>
        {total > 0 && current && (
          <motion.section
            data-testid="upload-tray"
            data-upload-done={done || undefined}
            aria-label="收图进度"
            className="sz-dock"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 12, transition: { duration: 0.16 } }}
            transition={springOrFade(SPRINGS.dialog, reduced)}
            onPointerEnter={() => setHeld(true)}
            onPointerLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) {
                setHeld(false);
              }
            }}
          >
            <div className="sz-dock-head">
              {!done ? (
                <MiniPrint entry={current} />
              ) : (
                <span className="sz-dock-glyph" data-failed={failed > 0 || undefined}>
                  <Icon icon={failed > 0 ? CircleAlert : Check} />
                </span>
              )}
              <p className="sz-dock-title" role="status">
                {!done ? '正在收图' : failed > 0 ? `${failed} 张没收进来` : `收好了 ${received.length} 张`}
                {!done && (
                  <span className="tabular-nums">
                    {finished} / {total}
                  </span>
                )}
              </p>
              {done && received.length > 0 && onSelect && (
                <button
                  type="button"
                  onClick={() => onSelect(received)}
                  data-testid="upload-select-batch"
                  data-tone="quiet"
                  className="sz-btn"
                >
                  选中这批
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen((prev) => !prev)}
                aria-expanded={open}
                aria-label={open ? '收起列表' : '展开列表'}
                data-testid="upload-tray-toggle"
                className="sz-icon-btn sz-dock-toggle"
              >
                <Icon icon={ChevronDown} />
              </button>
              {done && (
                <button
                  type="button"
                  onClick={clear}
                  aria-label="关闭"
                  data-testid="upload-tray-clear"
                  className="sz-icon-btn"
                >
                  <Icon icon={X} />
                </button>
              )}
              {!done && (
                <span
                  aria-hidden="true"
                  className="sz-dock-level"
                  style={{ transform: `scaleX(${Math.max(0.04, level / 100)})` }}
                />
              )}
            </div>

            <ul data-testid="upload-queue-list" hidden={!open} className="sz-dock-list">
              {entries.map((entry) => (
                <li
                  key={entry.id}
                  data-testid="upload-queue-item"
                  data-upload-status={entry.stage}
                  style={{ '--level': `${STAGES[entry.stage].level}%` } as React.CSSProperties}
                >
                  <MiniPrint entry={entry} />
                  <div className="sz-dock-text">
                    <b>{entry.fileName}</b>
                    {entry.stage === 'error' ? (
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
                    ) : (
                      <span>{STAGES[entry.stage].label}</span>
                    )}
                  </div>
                  {STAGES[entry.stage].level === 100 && (
                    <Check size={16} strokeWidth={1.75} className="sz-dock-done" aria-hidden="true" />
                  )}
                </li>
              ))}
            </ul>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
