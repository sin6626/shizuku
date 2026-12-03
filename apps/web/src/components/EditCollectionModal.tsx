import type { AdminCollectionDTO } from '@shizuku/shared';
import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';

import { apiClient, formatApiErrorMessage } from '../lib/api';
import { createPanelTransition, useReducedMotionFlag } from '../lib/motion';
import { Icon } from './Icon';

export interface EditCollectionModalProps {
  readonly open: boolean;
  readonly collection: AdminCollectionDTO | null;
  readonly onClose: () => void;
  readonly onUpdated: (collection: AdminCollectionDTO) => void;
}

export function EditCollectionModal({
  open,
  collection,
  onClose,
  onUpdated,
}: EditCollectionModalProps) {
  const reducedMotion = useReducedMotionFlag();
  const panelTransition = createPanelTransition(reducedMotion);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [sortOrder, setSortOrder] = useState('0');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !collection) {
      return;
    }
    setName(collection.name);
    setDescription(collection.description ?? '');
    setSortOrder(String(collection.sortOrder));
    setErrorMessage(null);
    requestAnimationFrame(() => nameInputRef.current?.focus({ preventScroll: true }));

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [collection, onClose, open, submitting]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!collection || submitting) {
      return;
    }
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage('合集名称不能为空');
      return;
    }
    const parsedOrder = Number.parseInt(sortOrder, 10);
    if (!Number.isFinite(parsedOrder)) {
      setErrorMessage('排序值必须是整数');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const trimmedDesc = description.trim();
      const res = await apiClient.library.updateCollection(collection.id, {
        name: trimmedName,
        description: trimmedDesc,
        sortOrder: parsedOrder,
      });
      onUpdated(res.collection);
      onClose();
    } catch (err: unknown) {
      setErrorMessage(formatApiErrorMessage(err, '更新合集信息失败，请稍后重试'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && collection && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="编辑合集"
          data-testid="edit-collection-modal"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <motion.button
            type="button"
            aria-label="关闭编辑合集窗口"
            disabled={submitting}
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={panelTransition}
            className="fixed inset-0 bg-scrim"
          />

          <motion.div
            data-testid="edit-collection-panel"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            transition={panelTransition}
            className="relative z-10 w-full max-w-[440px] rounded-dialog bg-surface p-6 shadow-float md:p-8"
          >
            <div className="mb-6 flex items-center justify-between gap-4">
              <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-ink">
                编辑合集
              </h2>
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                aria-label="关闭"
                className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-tertiary hover:bg-mist hover:text-ink"
              >
                <Icon icon={X} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="edit-collection-name"
                  className="block text-[13px] font-medium text-ink-tertiary"
                >
                  合集名称
                </label>
                <input
                  ref={nameInputRef}
                  id="edit-collection-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={120}
                  required
                  data-testid="collection-edit-name"
                  className="h-10 w-full rounded-control border border-edge bg-surface px-3 text-[14px] text-ink focus:border-accent focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="edit-collection-desc"
                  className="block text-[13px] font-medium text-ink-tertiary"
                >
                  合集简介
                </label>
                <textarea
                  id="edit-collection-desc"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="可选，展示在公开合集页顶部"
                  data-testid="collection-edit-description"
                  className="w-full resize-y rounded-control border border-edge bg-surface p-3 text-[14px] text-ink placeholder:text-ink-tertiary focus:border-accent focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="edit-collection-order"
                  className="block text-[13px] font-medium text-ink-tertiary"
                >
                  排序权重（越小越靠前）
                </label>
                <input
                  id="edit-collection-order"
                  type="number"
                  step={1}
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
                  data-testid="collection-edit-sort-order"
                  className="h-10 w-32 rounded-control border border-edge bg-surface px-3 tabular-nums text-[14px] text-ink focus:border-accent focus:outline-none"
                />
              </div>

              {errorMessage && (
                <p role="alert" className="text-[14px] text-danger">
                  {errorMessage}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onClose}
                  className="inline-flex h-10 items-center justify-center rounded-control bg-mist px-4 text-[14px] font-medium text-ink hover:bg-fill"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submitting || name.trim().length === 0}
                  data-testid="collection-edit-submit"
                  className="inline-flex h-10 items-center justify-center rounded-control bg-accent px-4 text-[14px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60"
                >
                  {submitting ? '保存中…' : '保存更改'}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
