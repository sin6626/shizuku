import type { AdminCollectionDTO } from '@shizuku/shared';
import { AlertCircle, CheckCircle2, Info, Loader2, Upload, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { formatFileSize } from '../lib/lightbox-math';
import { createPanelTransition, useReducedMotionFlag } from '../lib/motion';
import { isHeicLikeFile, uploadImageFile, type UploadItemStage } from '../lib/upload';
import { Icon } from './Icon';

export interface UploadQueueEntry {
  readonly id: string;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly stage: UploadItemStage;
  readonly message: string;
  readonly mediaId?: string;
}

export interface LibraryUploadModalProps {
  readonly open: boolean;
  readonly collections: readonly AdminCollectionDTO[];
  readonly defaultCollectionId?: string;
  readonly pendingFiles: readonly File[];
  readonly onConsumePendingFiles: () => void;
  readonly onClose: () => void;
  readonly onUploadSucceeded: () => void;
}

function stageLabel(stage: UploadItemStage): string {
  switch (stage) {
    case 'queued':
      return '等待上传';
    case 'hashing':
      return '计算哈希…';
    case 'uploading':
      return '直传存储中…';
    case 'completing':
      return '处理缩略图…';
    case 'uploaded':
      return '已入库';
    case 'deduplicated':
      return '已存在，已自动去重复用';
    case 'restored':
      return '已从回收站复原';
    case 'error':
      return '上传未完成';
  }
}

export function LibraryUploadModal({
  open,
  collections,
  defaultCollectionId,
  pendingFiles,
  onConsumePendingFiles,
  onClose,
  onUploadSucceeded,
}: LibraryUploadModalProps) {
  const reducedMotion = useReducedMotionFlag();
  const panelTransition = createPanelTransition(reducedMotion);

  const [selectedCollectionIds, setSelectedCollectionIds] = useState<string[]>(
    defaultCollectionId ? [defaultCollectionId] : [],
  );
  const [entries, setEntries] = useState<UploadQueueEntry[]>([]);
  const [draggingOver, setDraggingOver] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const seqRef = useRef(0);
  const selectedColsRef = useRef<readonly string[]>(selectedCollectionIds);
  selectedColsRef.current = selectedCollectionIds;

  useEffect(() => {
    if (open && defaultCollectionId) {
      setSelectedCollectionIds((prev) =>
        prev.includes(defaultCollectionId) ? prev : [...prev, defaultCollectionId],
      );
    }
  }, [defaultCollectionId, open]);

  const enqueueFiles = useCallback(
    (files: readonly File[]) => {
      if (files.length === 0) {
        return;
      }

      const batch = files.map((file) => {
        seqRef.current += 1;
        return {
          id: `up-${Date.now()}-${seqRef.current}`,
          file,
        };
      });

      setEntries((prev) => [
        ...batch.map(({ id, file }) => ({
          id,
          fileName: file.name || '剪贴板图片.png',
          sizeBytes: file.size,
          stage: 'queued' as const,
          message: stageLabel('queued'),
        })),
        ...prev,
      ]);

      void (async () => {
        let anySucceeded = false;
        for (const { id, file } of batch) {
          try {
            const result = await uploadImageFile(file, {
              collectionIds: selectedColsRef.current,
              visibility: 'private',
              onStageChange: (stage) => {
                setEntries((prev) =>
                  prev.map((item) =>
                    item.id === id ? { ...item, stage, message: stageLabel(stage) } : item,
                  ),
                );
              },
            });
            anySucceeded = true;
            setEntries((prev) =>
              prev.map((item) =>
                item.id === id
                  ? {
                      ...item,
                      stage: result.status,
                      message: stageLabel(result.status),
                      mediaId: result.media.id,
                    }
                  : item,
              ),
            );
          } catch (err: unknown) {
            const errorMsg = err instanceof Error ? err.message : '上传失败，请重试';
            setEntries((prev) =>
              prev.map((item) =>
                item.id === id ? { ...item, stage: 'error', message: errorMsg } : item,
              ),
            );
          }
        }
        if (anySucceeded) {
          onUploadSucceeded();
        }
      })();
    },
    [onUploadSucceeded],
  );

  useEffect(() => {
    if (open && pendingFiles.length > 0) {
      enqueueFiles(pendingFiles);
      onConsumePendingFiles();
    }
  }, [enqueueFiles, onConsumePendingFiles, open, pendingFiles]);

  useEffect(() => {
    if (!open) {
      return;
    }
    closeBtnRef.current?.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  const toggleCollection = (id: string) => {
    setSelectedCollectionIds((prev) =>
      prev.includes(id) ? prev.filter((colId) => colId !== id) : [...prev, id],
    );
  };

  return (
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="上传图片"
          data-testid="upload-modal"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 md:p-6"
        >
          <motion.button
            type="button"
            aria-label="关闭上传窗口"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={panelTransition}
            className="fixed inset-0 bg-[rgba(24,24,24,0.2)]"
          />

          <motion.div
            data-testid="upload-modal-panel"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            transition={panelTransition}
            className="relative z-10 flex max-h-[84vh] w-full max-w-[520px] flex-col rounded-[24px] bg-[#FFFFFF] p-6 ring-1 ring-[rgba(24,24,24,0.08)] shadow-[0_4px_16px_rgba(24,24,24,0.06)] md:p-8"
          >
            <div className="mb-6 flex items-center justify-between gap-4">
              <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-[#181818]">
                上传图片
              </h2>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={onClose}
                aria-label="关闭"
                data-testid="upload-modal-close"
                className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-[#6A6A6A] hover:bg-[#F5F5F7] hover:text-[#181818]"
              >
                <Icon icon={X} />
              </button>
            </div>

            {/* Dropzone */}
            <div
              data-testid="upload-dropzone"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                setDraggingOver(true);
              }}
              onDragLeave={() => setDraggingOver(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDraggingOver(false);
                const dropped = Array.from(event.dataTransfer.files);
                enqueueFiles(dropped);
              }}
              className={`flex cursor-pointer flex-col items-center justify-center gap-3 rounded-[16px] border border-dashed px-6 py-10 text-center transition-colors duration-150 ${
                draggingOver
                  ? 'border-[#1D4ED8] bg-[rgba(29,78,216,0.08)]'
                  : 'border-[rgba(29,78,216,0.24)] bg-[rgba(29,78,216,0.03)] hover:bg-[rgba(29,78,216,0.06)]'
              }`}
            >
              <Icon icon={Upload} className="text-[#1D4ED8]" />
              <div className="space-y-1">
                <p className="text-[14px] font-medium text-[#181818]">
                  选择图片、拖放至此或按 ⌘V 粘贴
                </p>
                <p className="text-[14px] text-[#6A6A6A]">JPG · PNG · WebP · GIF · 最大 25 MB</p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/gif,.heic,.heif"
                data-testid="upload-file-input"
                className="hidden"
                onChange={(event) => {
                  const chosen = Array.from(event.target.files ?? []);
                  enqueueFiles(chosen);
                  event.target.value = '';
                }}
              />
            </div>

            {/* Optional target collection pills */}
            {collections.length > 0 && (
              <div className="mt-6 flex flex-wrap items-center gap-2">
                {collections.map((col) => {
                  const active = selectedCollectionIds.includes(col.id);
                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => toggleCollection(col.id)}
                      className={`rounded-full px-3 py-1 text-[14px] leading-6 font-medium transition duration-150 active:scale-[0.96] ${
                        active
                          ? 'bg-[#1D4ED8] text-[#FFFFFF]'
                          : 'bg-[#F5F5F7] text-[#6A6A6A] hover:text-[#181818]'
                      }`}
                    >
                      {col.name}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Upload queue feedback list */}
            {entries.length > 0 && (
              <ul
                data-testid="upload-queue-list"
                className="mt-4 min-h-0 flex-1 overflow-y-auto overscroll-contain"
              >
                {entries.map((entry) => {
                  const isBusy =
                    entry.stage === 'queued' ||
                    entry.stage === 'hashing' ||
                    entry.stage === 'uploading' ||
                    entry.stage === 'completing';
                  const isError = entry.stage === 'error';
                  // HEIC is browser-side guidance, not a failure: quiet amber cue instead of alarm red
                  const isGuidance = isError && isHeicLikeFile({ name: entry.fileName, type: '' });
                  const isDedupOrRestore =
                    entry.stage === 'deduplicated' || entry.stage === 'restored';

                  return (
                    <li
                      key={entry.id}
                      data-testid="upload-queue-item"
                      data-upload-status={entry.stage}
                      className="flex items-start justify-between gap-4 border-b border-[rgba(24,24,24,0.08)] py-4 text-[14px] last:border-b-0"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium text-[#181818]">
                            {entry.fileName}
                          </span>
                          <span className="shrink-0 tabular-nums text-[12px] text-[#6A6A6A]">
                            {formatFileSize(entry.sizeBytes)}
                          </span>
                        </div>
                        <p
                          role={isError ? 'alert' : undefined}
                          className={
                            isGuidance
                              ? 'text-[#6A6A6A]'
                              : isError
                              ? 'text-[#DC2626]'
                              : isDedupOrRestore
                                ? 'text-[#1D4ED8]'
                                : entry.stage === 'uploaded'
                                  ? 'text-[#15803D]'
                                  : 'text-[#6A6A6A]'
                          }
                        >
                          {entry.message}
                        </p>
                      </div>
                      <span className="shrink-0">
                        {isBusy ? (
                          <Icon icon={Loader2} className="animate-spin text-[#1D4ED8]" />
                        ) : isGuidance ? (
                          <Icon icon={Info} className="text-[#B45309]" />
                        ) : isError ? (
                          <Icon icon={AlertCircle} className="text-[#DC2626]" />
                        ) : (
                          <Icon
                            icon={CheckCircle2}
                            className={isDedupOrRestore ? 'text-[#1D4ED8]' : 'text-[#15803D]'}
                          />
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
