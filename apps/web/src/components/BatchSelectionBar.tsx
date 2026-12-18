import type { AdminCollectionDTO, AdminMediaDTO, MediaBatchRequest } from '@shizuku/shared';
import { Eye, FolderMinus, FolderPlus, Lock, RotateCcw, Tag, Trash, X } from 'kubai-icons-react/line';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';

import { apiClient, formatApiErrorMessage } from '../lib/api';
import { PHONE_QUERY, useMedia } from '../lib/use-media';
import { dispatchLibraryMutated } from '../lib/library-events';
import { SPRINGS, springOrFade, useReducedMotionFlag } from '../lib/motion';
import { ConfirmDialog } from './ConfirmDialog';
import { chosenDropNumbers, formatDropNo } from './DropNo';
import { Icon } from './Icon';
import { Popover } from './ui/popover';
import { TagInput, withDraft } from './ui/tag-input';
import { dismissToast, notify } from './ui/toaster';

const UNDO_MS = 6000;

export interface BatchCompletedOptions {
  /** True when the current view already applied an optimistic update and must not flash-reload. */
  readonly optimisticHandled?: boolean;
}

export interface BatchSelectionBarProps {
  readonly selectedIds: readonly string[];
  /** Where the picture on the done toast comes from. */
  readonly previewItems: readonly AdminMediaDTO[];
  readonly collections: readonly AdminCollectionDTO[];
  readonly currentCollectionId?: string;
  readonly isTrashView?: boolean;
  /** Total items currently loaded in the view, enabling select-all / deselect-all in the bar. */
  readonly totalCount?: number;
  /** How many the list holds, loaded or not: the chosen ones are named by their drop numbers on it. */
  readonly total: number;
  readonly onToggleSelectAll?: () => void;
  /** Optimistically removes trashed items and returns a rollback/undo restorer. */
  readonly onOptimisticTrash?: (ids: readonly string[]) => {
    readonly restoreOptimistic: () => void;
  };
  readonly onClearSelection: () => void;
  readonly onBatchCompleted: (options?: BatchCompletedOptions) => void;
  readonly onError: (message: string) => void;
}

type ActivePopover = 'collection' | 'tag' | 'visibility' | null;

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
  totalCount,
  total,
  onToggleSelectAll,
  onOptimisticTrash,
  onClearSelection,
  onBatchCompleted,
  onError,
}: BatchSelectionBarProps) {
  const reducedMotion = useReducedMotionFlag();
  const phone = useMedia(PHONE_QUERY);

  const [busy, setBusy] = useState(false);
  const [activePopover, setActivePopover] = useState<ActivePopover>(null);
  const [tagChips, setTagChips] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [purgeConfirmOpen, setPurgeConfirmOpen] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);

  const tagInputRef = useRef<HTMLInputElement>(null);

  const count = selectedIds.length;
  const visible = count > 0;
  const allSelected = totalCount !== undefined && totalCount > 0 && count >= totalCount;
  const lastPicked = previewItems.find((item) => item.id === selectedIds[selectedIds.length - 1]);
  // Read like a strip of film in the order they hang: the first three numbers, then how many more
  const numbers = chosenDropNumbers(previewItems, new Set(selectedIds), total);
  const shown = numbers.slice(0, 3);
  const strip =
    shown.length > 0 ? `${formatDropNo(...shown)}${count > shown.length ? ` +${count - shown.length}` : ''}` : `${count} 张`;

  useEffect(() => {
    if (!visible) {
      setActivePopover(null);
      setPurgeConfirmOpen(false);
      setPurgeError(null);
      setTagChips([]);
      setTagDraft('');
    }
  }, [visible]);

  const undoTrash = async (ids: readonly string[]) => {
    try {
      await apiClient.library.batchMedia({ ids: [...ids], action: 'restore' });
      dispatchLibraryMutated();
    } catch (err: unknown) {
      onError(formatApiErrorMessage(err, '没能撤销，图还在回收站里'));
    }
  };

  const executeOptimisticTrash = async () => {
    if (busy || selectedIds.length === 0 || !onOptimisticTrash) {
      return;
    }
    const ids = [...selectedIds];
    const thumbUrl = lastPicked?.thumbUrl;

    setActivePopover(null);
    const { restoreOptimistic } = onOptimisticTrash(ids);
    onClearSelection();

    let undone = false;
    let trashFailed = false;
    const trashPromise = apiClient.library
      .batchMedia({ ids, action: 'trash' })
      .then(() => {
        if (!undone) {
          onBatchCompleted({ optimisticHandled: true });
        }
      })
      .catch((err: unknown) => {
        trashFailed = true;
        if (!undone) {
          restoreOptimistic();
          dismissToast('batch-trash');
          onError(formatApiErrorMessage(err, '移入回收站失败，已恢复原位'));
        }
      });

    notify({
      id: 'batch-trash',
      message: `${ids.length} 张已移入回收站`,
      thumbUrl,
      duration: UNDO_MS,
      action: {
        label: '撤销',
        onClick: () => {
          undone = true;
          restoreOptimistic();
          void (async () => {
            await trashPromise;
            if (trashFailed) {
              return;
            }
            try {
              await apiClient.library.batchMedia({ ids, action: 'restore' });
              onBatchCompleted({ optimisticHandled: true });
            } catch (err: unknown) {
              onError(formatApiErrorMessage(err, '没能撤销，图还在回收站里'));
              dispatchLibraryMutated();
            }
          })();
        },
      },
    });
  };

  const executeBatch = async (input: BatchActionInput, doneMessage?: string) => {
    if (input.action === 'trash' && onOptimisticTrash) {
      await executeOptimisticTrash();
      return;
    }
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
      const thumbUrl = lastPicked?.thumbUrl;
      await apiClient.library.batchMedia(request);
      if (input.action === 'trash') {
        const ids = request.ids;
        notify({
          id: 'batch-trash',
          message: `${ids.length} 张已移入回收站`,
          thumbUrl,
          duration: UNDO_MS,
          action: { label: '撤销', onClick: () => void undoTrash(ids) },
        });
      } else if (doneMessage) {
        notify({ kind: 'done', message: doneMessage, thumbUrl });
      }
      onBatchCompleted();
    } catch (err: unknown) {
      onError(formatApiErrorMessage(err, '批量操作失败，请稍后重试'));
    } finally {
      setBusy(false);
    }
  };

  const pendingTags = withDraft(tagChips, tagDraft);

  const handleSubmitBatchTags = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pendingTags.length === 0) {
      return;
    }
    await executeBatch(
      { action: 'add_tags', payload: { tags: pendingTags } },
      `${count} 张加上了 ${pendingTags.map((tag) => `#${tag}`).join(' ')}`,
    );
    setTagChips([]);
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

  const toggle = (which: Exclude<ActivePopover, null>) => (open: boolean) =>
    setActivePopover(open ? which : null);

  const collectionPicker = (
    <Popover
      open={activePopover === 'collection'}
      onOpenChange={toggle('collection')}
      label="选择目标合集"
      testId="batch-collection-popover"
      className="w-[260px]"
      trigger={
        <button
          type="button"
          disabled={busy}
          data-testid="batch-add-collection-btn"
          data-tone="quiet"
          className="sz-btn"
        >
          <Icon icon={FolderPlus} />
          <span>{phone ? '合集' : '加入合集'}</span>
        </button>
      }
    >
      <div className="sz-menu-heading">加入合集</div>
      {collections.length > 0 ? (
        collections.map((col) => (
          <button
            key={col.id}
            type="button"
            disabled={busy || col.id === currentCollectionId}
            onClick={() =>
              void executeBatch(
                { action: 'add_collections', payload: { collectionIds: [col.id] } },
                `${count} 张加入了「${col.name}」`,
              )
            }
            data-testid={`batch-collection-option-${col.id}`}
            className="sz-menu-item sz-menu-button"
          >
            {col.coverThumbUrl ? (
              <img src={col.coverThumbUrl} alt="" className="sz-menu-thumb" />
            ) : (
              <span className="sz-menu-thumb" />
            )}
            <span className="sz-menu-label">{col.name}</span>
            <span className="sz-menu-meta tabular-nums">{col.mediaCount}</span>
          </button>
        ))
      ) : (
        <div className="sz-menu-heading">还没有合集</div>
      )}
      {currentCollectionId && (
        <>
          <div className="sz-menu-separator" />
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void executeBatch(
                {
                  action: 'remove_collections',
                  payload: { collectionIds: [currentCollectionId] },
                },
                `${count} 张移出了这个合集`,
              )
            }
            data-testid="batch-remove-collection-btn"
            data-tone="danger"
            className="sz-menu-item sz-menu-button"
          >
            <Icon icon={FolderMinus} />
            <span className="sz-menu-label">移出这个合集</span>
          </button>
        </>
      )}
    </Popover>
  );

  const visibilityButtons = (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          void executeBatch(
            { action: 'set_visibility', payload: { visibility: 'public' } },
            `${count} 张挂上了公开图墙`,
          )
        }
        data-testid="batch-set-public-btn"
        data-tone="quiet"
        className={phone ? 'sz-menu-item sz-menu-button' : 'sz-btn'}
      >
        <Icon icon={Eye} />
        <span className={phone ? 'sz-menu-label' : undefined}>公开</span>
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          void executeBatch(
            { action: 'set_visibility', payload: { visibility: 'private' } },
            `${count} 张收回了私库`,
          )
        }
        data-testid="batch-set-private-btn"
        data-tone="quiet"
        className={phone ? 'sz-menu-item sz-menu-button' : 'sz-btn'}
      >
        <Icon icon={Lock} />
        <span className={phone ? 'sz-menu-label' : undefined}>私密</span>
      </button>
    </>
  );

  return (
    <>
      <AnimatePresence>
        {visible && (
          <motion.div
            role="toolbar"
            aria-label="批量图片操作"
            data-testid="batch-selection-bar"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 12, transition: { duration: 0.16, ease: 'easeIn' } }
            }
            transition={springOrFade(SPRINGS.dialog, reducedMotion)}
            data-batch-bar=""
            className="sz-batch"
          >
            <span className="sz-batch-count">
              <span aria-hidden="true">已选</span>
              <b data-testid="batch-selected-count" aria-hidden="true" className="sz-no">
                <motion.span
                  key={strip}
                  initial={reducedMotion ? false : { y: -6, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={springOrFade(SPRINGS.pop, reducedMotion)}
                >
                  {strip}
                </motion.span>
              </b>
              <span className="sr-only">已选 {count} 张</span>
            </span>

            {onToggleSelectAll && totalCount !== undefined && totalCount > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={onToggleSelectAll}
                data-testid="batch-select-all-btn"
                data-tone="quiet"
                className="sz-btn sz-batch-select-all"
              >
                {allSelected ? '取消全选' : '全选'}
              </button>
            )}

            <span className="sz-batch-sep" aria-hidden="true" />

            {isTrashView ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void executeBatch({ action: 'restore' }, `${count} 张放回了图库`)}
                  data-testid="batch-restore-btn"
                  data-tone="quiet"
                  className="sz-btn"
                >
                  <Icon icon={RotateCcw} />
                  <span>放回图库</span>
                </button>
                {/* The one solid red in the library, set apart from the way back */}
                <span className="sz-batch-sep sz-batch-sep-wide" aria-hidden="true" />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setPurgeError(null);
                    setPurgeConfirmOpen(true);
                  }}
                  data-testid="batch-purge-btn"
                  data-tone="solid-danger"
                  className="sz-btn"
                >
                  <Icon icon={Trash} />
                  <span>彻底删除 {count} 张</span>
                </button>
              </>
            ) : (
              <>
                {collectionPicker}
                <Popover
                  open={activePopover === 'tag'}
                  onOpenChange={toggle('tag')}
                  label="加标签"
                  testId="batch-tag-popover"
                  className="sz-tag-pop"
                  initialFocus={tagInputRef}
                  trigger={
                    <button
                      type="button"
                      disabled={busy}
                      data-testid="batch-tag-btn"
                      data-tone="quiet"
                      className="sz-btn"
                    >
                      <Icon icon={Tag} />
                      <span>标签</span>
                    </button>
                  }
                >
                  <form onSubmit={handleSubmitBatchTags} className="grid gap-3 p-2">
                    <TagInput
                      ref={tagInputRef}
                      tags={tagChips}
                      draft={tagDraft}
                      onChange={(tags, draft) => {
                        setTagChips(tags);
                        setTagDraft(draft);
                      }}
                      label="要加的标签"
                      placeholder="输入标签，回车或逗号隔开"
                      testId="batch-tag-input"
                    />
                    <button
                      type="submit"
                      disabled={busy || pendingTags.length === 0}
                      data-testid="batch-tag-submit"
                      data-tone="primary"
                      className="sz-btn justify-self-end"
                    >
                      给 {count} 张加上
                    </button>
                  </form>
                </Popover>
                {phone ? (
                  <Popover
                    open={activePopover === 'visibility'}
                    onOpenChange={toggle('visibility')}
                    label="谁能看到"
                    testId="batch-visibility-popover"
                    className="w-[200px]"
                    trigger={
                      <button
                        type="button"
                        disabled={busy}
                        data-testid="batch-visibility-btn"
                        data-tone="quiet"
                        className="sz-btn"
                      >
                        <Icon icon={Eye} />
                        <span>可见</span>
                      </button>
                    }
                  >
                    {visibilityButtons}
                  </Popover>
                ) : (
                  visibilityButtons
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void executeBatch({ action: 'trash' })}
                  data-testid="batch-trash-btn"
                  data-tone="danger"
                  className="sz-btn"
                >
                  <Icon icon={Trash} />
                  <span>删除</span>
                </button>
              </>
            )}

            <span className="sz-batch-sep" aria-hidden="true" />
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
