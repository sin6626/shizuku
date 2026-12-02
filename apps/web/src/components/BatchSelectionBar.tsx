import type { AdminCollectionDTO, MediaBatchRequest } from '@shizuku/shared';
import {
  Eye,
  EyeOff,
  FolderMinus,
  FolderPlus,
  RotateCcw,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';

import { parseTagInput } from '../lib/admin-helpers';
import { apiClient, formatApiErrorMessage } from '../lib/api';
import { createPanelTransition, useReducedMotionFlag } from '../lib/motion';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';

export interface BatchSelectionBarProps {
  readonly selectedIds: readonly string[];
  readonly collections: readonly AdminCollectionDTO[];
  readonly currentCollectionId?: string;
  readonly isTrashView?: boolean;
  readonly onClearSelection: () => void;
  readonly onBatchCompleted: () => void;
  readonly onError: (message: string) => void;
}

type ActivePopover = 'collection' | 'tag' | null;

type BatchActionInput =
  | { readonly action: 'add_collections'; readonly payload: { readonly collectionIds: string[] } }
  | { readonly action: 'remove_collections'; readonly payload: { readonly collectionIds: string[] } }
  | { readonly action: 'add_tags'; readonly payload: { readonly tags: string[] } }
  | { readonly action: 'remove_tags'; readonly payload: { readonly tags: string[] } }
  | { readonly action: 'set_visibility'; readonly payload: { readonly visibility: 'private' | 'public' } }
  | { readonly action: 'trash' }
  | { readonly action: 'restore' }
  | { readonly action: 'purge' };

const BAR_BTN_CLASS =
  'inline-flex h-9 shrink-0 items-center gap-2 rounded-[8px] px-3 text-[14px] font-medium whitespace-nowrap text-[#181818] transition-colors hover:bg-[#F5F5F7] disabled:opacity-50';

export function BatchSelectionBar({
  selectedIds,
  collections,
  currentCollectionId,
  isTrashView = false,
  onClearSelection,
  onBatchCompleted,
  onError,
}: BatchSelectionBarProps) {
  const reducedMotion = useReducedMotionFlag();
  const panelTransition = createPanelTransition(reducedMotion);

  const [busy, setBusy] = useState(false);
  const [activePopover, setActivePopover] = useState<ActivePopover>(null);
  const [tagDraft, setTagDraft] = useState('');
  const [purgeConfirmOpen, setPurgeConfirmOpen] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);

  const barRef = useRef<HTMLDivElement>(null);
  const tagInputRef = useRef<HTMLInputElement>(null);

  const count = selectedIds.length;
  const visible = count > 0;

  useEffect(() => {
    if (!visible) {
      setActivePopover(null);
      setPurgeConfirmOpen(false);
      setPurgeError(null);
      setTagDraft('');
    }
  }, [visible]);

  useEffect(() => {
    if (activePopover === 'tag') {
      requestAnimationFrame(() => tagInputRef.current?.focus({ preventScroll: true }));
    }
  }, [activePopover]);

  useEffect(() => {
    if (!activePopover) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (
        barRef.current &&
        event.target instanceof Node &&
        !barRef.current.contains(event.target)
      ) {
        setActivePopover(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setActivePopover(null);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [activePopover]);

  const executeBatch = async (input: BatchActionInput) => {
    if (busy || selectedIds.length === 0) {
      return;
    }
    setBusy(true);
    setActivePopover(null);
    try {
      let request: MediaBatchRequest;
      switch (input.action) {
        case 'add_collections':
          request = {
            ids: [...selectedIds],
            action: 'add_collections',
            payload: { collectionIds: [...input.payload.collectionIds] },
          };
          break;
        case 'remove_collections':
          request = {
            ids: [...selectedIds],
            action: 'remove_collections',
            payload: { collectionIds: [...input.payload.collectionIds] },
          };
          break;
        case 'add_tags':
          request = {
            ids: [...selectedIds],
            action: 'add_tags',
            payload: { tags: [...input.payload.tags] },
          };
          break;
        case 'remove_tags':
          request = {
            ids: [...selectedIds],
            action: 'remove_tags',
            payload: { tags: [...input.payload.tags] },
          };
          break;
        case 'set_visibility':
          request = {
            ids: [...selectedIds],
            action: 'set_visibility',
            payload: { visibility: input.payload.visibility },
          };
          break;
        case 'trash':
          request = { ids: [...selectedIds], action: 'trash' };
          break;
        case 'restore':
          request = { ids: [...selectedIds], action: 'restore' };
          break;
        case 'purge':
          request = { ids: [...selectedIds], action: 'purge' };
          break;
      }
      await apiClient.library.batchMedia(request);
      onBatchCompleted();
    } catch (err: unknown) {
      onError(formatApiErrorMessage(err, '批量操作失败，请稍后重试'));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitBatchTags = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = parseTagInput(tagDraft);
    if (parsed.length === 0) {
      return;
    }
    await executeBatch({ action: 'add_tags', payload: { tags: parsed } });
    setTagDraft('');
  };

  const handleConfirmBatchPurge = async () => {
    if (busy || selectedIds.length === 0) {
      return;
    }
    setBusy(true);
    setPurgeError(null);
    try {
      await apiClient.library.batchMedia({
        ids: [...selectedIds],
        action: 'purge',
      });
      setPurgeConfirmOpen(false);
      onBatchCompleted();
    } catch (err: unknown) {
      setPurgeError(formatApiErrorMessage(err, '批量彻底删除失败，请重试'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <AnimatePresence>
        {visible && (
          <motion.div
            ref={barRef}
            role="toolbar"
            aria-label="批量图片操作"
            data-testid="batch-selection-bar"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 20, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.96 }}
            transition={panelTransition}
            data-batch-bar=""
            className="fixed bottom-[calc(24px+env(safe-area-inset-bottom))] left-1/2 z-40 max-w-[calc(100vw-24px)] -translate-x-1/2 rounded-[16px] bg-[#FFFFFF] p-2 ring-1 ring-[rgba(24,24,24,0.08)] shadow-[0_4px_16px_rgba(24,24,24,0.06)] xl:left-[calc(50%+116px)]"
          >
            {/* Solid #FFFFFF upward popover: Add to collection */}
            <AnimatePresence>
              {activePopover === 'collection' && (
                <motion.div
                  data-testid="batch-collection-popover"
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
                  transition={panelTransition}
                  className="absolute bottom-[calc(100%+8px)] left-0 z-50 max-h-[260px] w-[240px] overflow-y-auto rounded-[16px] bg-[#FFFFFF] p-2 ring-1 ring-[rgba(24,24,24,0.08)] shadow-[0_4px_16px_rgba(24,24,24,0.06)]"
                >
                  <div className="px-2 py-1 text-[12px] font-medium text-[#6A6A6A]">
                    选择目标合集
                  </div>
                  {collections.length > 0 ? (
                    collections.map((col) => (
                      <button
                        key={col.id}
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void executeBatch({
                            action: 'add_collections',
                            payload: { collectionIds: [col.id] },
                          })
                        }
                        data-testid={`batch-collection-option-${col.id}`}
                        className="flex h-9 w-full items-center justify-between gap-2 rounded-[8px] px-3 text-left text-[14px] text-[#181818] hover:bg-[#F5F5F7]"
                      >
                        <span className="truncate">{col.name}</span>
                        <span className="shrink-0 tabular-nums text-[12px] text-[#6A6A6A]">
                          {col.mediaCount}
                        </span>
                      </button>
                    ))
                  ) : (
                    <div className="px-3 py-2 text-[14px] text-[#6A6A6A]">暂无合集</div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Solid #FFFFFF upward popover: Batch add tags */}
            <AnimatePresence>
              {activePopover === 'tag' && (
                <motion.form
                  onSubmit={handleSubmitBatchTags}
                  data-testid="batch-tag-popover"
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
                  transition={panelTransition}
                  className="absolute bottom-[calc(100%+8px)] left-1/2 z-50 flex w-[280px] -translate-x-1/2 items-center gap-2 rounded-[16px] bg-[#FFFFFF] p-3 ring-1 ring-[rgba(24,24,24,0.08)] shadow-[0_4px_16px_rgba(24,24,24,0.06)]"
                >
                  <input
                    ref={tagInputRef}
                    type="text"
                    value={tagDraft}
                    onChange={(e) => setTagDraft(e.target.value)}
                    placeholder="输入标签，逗号或空格分隔"
                    data-testid="batch-tag-input"
                    className="h-9 min-w-0 flex-1 rounded-[8px] bg-[#F5F5F7] px-3 text-[14px] text-[#181818] placeholder:text-[#6A6A6A] focus:bg-[#FFFFFF] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                  <button
                    type="submit"
                    disabled={busy || parseTagInput(tagDraft).length === 0}
                    data-testid="batch-tag-submit"
                    className="inline-flex h-9 shrink-0 items-center justify-center rounded-[8px] bg-[#1D4ED8] px-3 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#1E40AF] disabled:opacity-50"
                  >
                    添加
                  </button>
                </motion.form>
              )}
            </AnimatePresence>

            <div className="flex flex-wrap items-center justify-center gap-1 sm:flex-nowrap">
              <span
                data-testid="batch-selected-count"
                className="shrink-0 px-3 tabular-nums text-[14px] font-semibold whitespace-nowrap text-[#1D4ED8]"
              >
                已选 {count} 张
              </span>

              <span className="hidden h-4 w-px bg-[rgba(24,24,24,0.08)] sm:inline-block" />

              {isTrashView ? (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void executeBatch({ action: 'restore' })}
                    data-testid="batch-restore-btn"
                    className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[8px] bg-[#1D4ED8] px-3 text-[14px] font-medium whitespace-nowrap text-[#FFFFFF] hover:bg-[#1E40AF] disabled:opacity-50"
                  >
                    <Icon icon={RotateCcw} />
                    <span>批量恢复</span>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setPurgeError(null);
                      setPurgeConfirmOpen(true);
                    }}
                    data-testid="batch-purge-btn"
                    className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[8px] px-3 text-[14px] font-medium whitespace-nowrap text-[#DC2626] hover:bg-[rgba(220,38,38,0.08)] disabled:opacity-50"
                  >
                    <Icon icon={Trash2} />
                    <span>彻底删除</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      setActivePopover((prev) => (prev === 'collection' ? null : 'collection'))
                    }
                    aria-expanded={activePopover === 'collection'}
                    data-testid="batch-add-collection-btn"
                    className={BAR_BTN_CLASS}
                  >
                    <Icon icon={FolderPlus} />
                    <span>加入合集</span>
                  </button>

                  {currentCollectionId && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void executeBatch({
                          action: 'remove_collections',
                          payload: { collectionIds: [currentCollectionId] },
                        })
                      }
                      data-testid="batch-remove-collection-btn"
                      className={BAR_BTN_CLASS}
                    >
                      <Icon icon={FolderMinus} />
                      <span>移出合集</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setActivePopover((prev) => (prev === 'tag' ? null : 'tag'))}
                    aria-expanded={activePopover === 'tag'}
                    data-testid="batch-tag-btn"
                    className={BAR_BTN_CLASS}
                  >
                    <Icon icon={Tag} />
                    <span>打标签</span>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void executeBatch({
                        action: 'set_visibility',
                        payload: { visibility: 'public' },
                      })
                    }
                    data-testid="batch-set-public-btn"
                    className={BAR_BTN_CLASS}
                  >
                    <Icon icon={Eye} />
                    <span>公开</span>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void executeBatch({
                        action: 'set_visibility',
                        payload: { visibility: 'private' },
                      })
                    }
                    data-testid="batch-set-private-btn"
                    className={BAR_BTN_CLASS}
                  >
                    <Icon icon={EyeOff} />
                    <span>私密</span>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void executeBatch({ action: 'trash' })}
                    data-testid="batch-trash-btn"
                    className="inline-flex h-9 shrink-0 items-center gap-2 rounded-[8px] px-3 text-[14px] font-medium whitespace-nowrap text-[#DC2626] hover:bg-[rgba(220,38,38,0.08)] disabled:opacity-50"
                  >
                    <Icon icon={Trash2} />
                    <span>移入回收站</span>
                  </button>
                </>
              )}

              <span className="hidden h-4 w-px bg-[rgba(24,24,24,0.08)] sm:inline-block" />

              <button
                type="button"
                disabled={busy}
                onClick={onClearSelection}
                aria-label="取消选择"
                data-testid="batch-clear-btn"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] text-[#6A6A6A] hover:bg-[#F5F5F7] hover:text-[#181818] disabled:opacity-50"
              >
                <Icon icon={X} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={purgeConfirmOpen}
        title={`彻底删除这 ${count} 张图片？`}
        description="彻底删除后将同步清理云端原图与缩略图文件，此操作无法恢复。"
        confirmLabel="彻底删除"
        tone="danger"
        busy={busy}
        errorMessage={purgeError}
        onConfirm={handleConfirmBatchPurge}
        onCancel={() => setPurgeConfirmOpen(false)}
      />
    </>
  );
}
