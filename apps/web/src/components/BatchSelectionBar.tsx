import type { AdminCollectionDTO, AdminMediaDTO, MediaBatchRequest } from '@shizuku/shared';
import {
  Eye,
  FolderMinus,
  FolderPlus,
  Lock,
  RotateCcw,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';

import { parseTagInput } from '../lib/admin-helpers';
import { apiClient, formatApiErrorMessage } from '../lib/api';
import { dispatchLibraryMutated } from '../lib/library-events';
import { createPanelTransition, useReducedMotionFlag } from '../lib/motion';
import { ClickAway } from './ClickAway';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';
import { Toast } from './Toast';

const UNDO_MS = 6000;

export interface BatchSelectionBarProps {
  readonly selectedIds: readonly string[];
  /** Where the little stack of selected pictures comes from. */
  readonly previewItems: readonly AdminMediaDTO[];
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

export function BatchSelectionBar({
  selectedIds,
  previewItems,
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
  /** Pictures that just went to the trash and can still come straight back. */
  const [trashed, setTrashed] = useState<readonly string[] | null>(null);

  const tagInputRef = useRef<HTMLInputElement>(null);

  const count = selectedIds.length;
  const visible = count > 0;
  const stack = selectedIds
    .slice(-3)
    .flatMap((id) => previewItems.find((item) => item.id === id) ?? []);

  useEffect(() => {
    if (!visible) {
      setActivePopover(null);
      setPurgeConfirmOpen(false);
      setPurgeError(null);
      setTagDraft('');
    }
  }, [visible]);

  useEffect(() => {
    if (!trashed) {
      return;
    }
    const timer = window.setTimeout(() => setTrashed(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [trashed]);

  const undoTrash = async (ids: readonly string[]) => {
    setTrashed(null);
    try {
      await apiClient.library.batchMedia({ ids: [...ids], action: 'restore' });
      dispatchLibraryMutated();
    } catch (err: unknown) {
      onError(formatApiErrorMessage(err, '没能撤销，图还在回收站里'));
    }
  };

  useEffect(() => {
    if (activePopover === 'tag') {
      requestAnimationFrame(() => tagInputRef.current?.focus({ preventScroll: true }));
    }
  }, [activePopover]);

  useEffect(() => {
    if (!activePopover) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setActivePopover(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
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
      setTrashed(input.action === 'trash' ? request.ids : null);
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
      {activePopover && <ClickAway onClick={() => setActivePopover(null)} />}
      <AnimatePresence>
        {visible && (
          <motion.div
            role="toolbar"
            aria-label="批量图片操作"
            data-testid="batch-selection-bar"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 20, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.96 }}
            transition={panelTransition}
            data-batch-bar=""
            style={{ x: '-50%' }}
            className="sz-batch"
          >
            {/* Add to collection */}
            <AnimatePresence>
              {activePopover === 'collection' && (
                <motion.div
                  data-testid="batch-collection-popover"
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
                  transition={panelTransition}
                  className="absolute bottom-[calc(100%+8px)] left-0 z-50 max-h-[260px] w-[240px] overflow-y-auto rounded-menu bg-surface p-2 shadow-float"
                >
                  <div className="px-2 py-1 text-[12px] font-medium text-ink-tertiary">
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
                        className="flex h-9 w-full items-center justify-between gap-2 rounded-control px-3 text-left text-[14px] text-ink hover:bg-mist"
                      >
                        <span className="truncate">{col.name}</span>
                        <span className="shrink-0 tabular-nums text-[12px] text-ink-tertiary">
                          {col.mediaCount}
                        </span>
                      </button>
                    ))
                  ) : (
                    <div className="px-3 py-2 text-[14px] text-ink-tertiary">暂无合集</div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Batch add tags */}
            <AnimatePresence>
              {activePopover === 'tag' && (
                <motion.form
                  onSubmit={handleSubmitBatchTags}
                  data-testid="batch-tag-popover"
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
                  transition={panelTransition}
                  className="absolute bottom-[calc(100%+8px)] left-1/2 z-50 flex w-[280px] -translate-x-1/2 items-center gap-2 rounded-menu bg-surface p-3 shadow-float"
                >
                  <input
                    ref={tagInputRef}
                    type="text"
                    value={tagDraft}
                    onChange={(e) => setTagDraft(e.target.value)}
                    placeholder="输入标签，逗号或空格分隔"
                    data-testid="batch-tag-input"
                    className="h-9 min-w-0 flex-1 rounded-control bg-mist px-3 text-[14px] text-ink placeholder:text-ink-tertiary focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent"
                  />
                  <button
                    type="submit"
                    disabled={busy || parseTagInput(tagDraft).length === 0}
                    data-testid="batch-tag-submit"
                    className="inline-flex h-9 shrink-0 items-center justify-center rounded-control bg-accent px-3 text-[14px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
                  >
                    添加
                  </button>
                </motion.form>
              )}
            </AnimatePresence>

            <span className="sz-stack" aria-hidden="true">
              {stack.map((item, index) => (
                <img
                  key={item.id}
                  src={item.thumbUrl}
                  alt=""
                  style={{ rotate: `${(index - (stack.length - 1) / 2) * 7}deg` }}
                />
              ))}
            </span>
            <b data-testid="batch-selected-count" className="tabular-nums">
              {count} 张
            </b>

            {isTrashView ? (
              <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void executeBatch({ action: 'restore' })}
                    data-testid="batch-restore-btn"
                    data-tone="quiet"
                    className="sz-btn"
                  >
                    <Icon icon={RotateCcw} />
                    <span>放回</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setPurgeError(null);
                      setPurgeConfirmOpen(true);
                    }}
                    data-testid="batch-purge-btn"
                    data-tone="danger"
                    className="sz-btn"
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
                    data-testid="batch-add-collection-btn"
                    data-tone="quiet"
                    aria-expanded={activePopover === 'collection'}
                    className="sz-btn"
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
                    data-tone="quiet"
                    className="sz-btn"
                  >
                    <Icon icon={FolderMinus} />
                    <span>移出合集</span>
                  </button>
                )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setActivePopover((prev) => (prev === 'tag' ? null : 'tag'))}
                    data-testid="batch-tag-btn"
                    data-tone="quiet"
                    aria-expanded={activePopover === 'tag'}
                    className="sz-btn"
                  >
                    <Icon icon={Tag} />
                    <span>标签</span>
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
                    data-tone="quiet"
                    className="sz-btn"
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
                    data-tone="quiet"
                    className="sz-btn"
                  >
                    <Icon icon={Lock} />
                    <span>私密</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void executeBatch({ action: 'trash' })}
                    data-testid="batch-trash-btn"
                    data-tone="danger"
                    className="sz-btn"
                  >
                    <Icon icon={Trash2} />
                    <span>删除</span>
                  </button>
              </>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={onClearSelection}
              aria-label="取消选择"
              data-testid="batch-clear-btn"
              className="sz-icon-btn"
            >
              <Icon icon={X} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <Toast
        message={trashed && `${trashed.length} 张已移入回收站`}
        action={trashed && { label: '撤销', onClick: () => void undoTrash(trashed) }}
      />

      <ConfirmDialog
        open={purgeConfirmOpen}
        title={`彻底删除这 ${count} 张图片？`}
        description="云端的原图和缩略图会一起删除，无法恢复。"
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
