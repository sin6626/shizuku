import type { AdminCollectionDTO, Visibility } from '@shizuku/shared';
import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';

import { apiClient, formatApiErrorMessage } from '../lib/api';
import { createPanelTransition, useReducedMotionFlag } from '../lib/motion';
import { Icon } from './Icon';

export interface CreateCollectionModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onCreated: (collection: AdminCollectionDTO) => void;
}

export function CreateCollectionModal({ open, onClose, onCreated }: CreateCollectionModalProps) {
  const reducedMotion = useReducedMotionFlag();
  const panelTransition = createPanelTransition(reducedMotion);

  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('private');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setName('');
    setVisibility('private');
    setErrorMessage(null);
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || submitting) {
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await apiClient.library.createCollection({
        name: trimmed,
        visibility,
      });
      onCreated(res.collection);
      onClose();
    } catch (err: unknown) {
      setErrorMessage(formatApiErrorMessage(err, '创建合集失败，请稍后重试'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="新建合集"
          data-testid="create-collection-modal"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <motion.button
            type="button"
            aria-label="关闭新建合集窗口"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={panelTransition}
            className="fixed inset-0 bg-[rgba(24,24,24,0.2)]"
          />

          <motion.div
            data-testid="create-collection-panel"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            transition={panelTransition}
            className="relative z-10 w-full max-w-[400px] rounded-[24px] bg-[#FFFFFF] p-6 ring-1 ring-[rgba(24,24,24,0.08)] shadow-[0_4px_16px_rgba(24,24,24,0.06)] md:p-8"
          >
            <div className="mb-6 flex items-center justify-between gap-4">
              <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-[#181818]">
                新建合集
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭"
                className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-[#6A6A6A] hover:bg-[#F5F5F7] hover:text-[#181818]"
              >
                <Icon icon={X} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <label htmlFor="new-collection-name" className="sr-only">
                  合集名称
                </label>
                <input
                  ref={inputRef}
                  id="new-collection-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="合集名称"
                  maxLength={120}
                  required
                  data-testid="new-collection-name-input"
                  className="h-11 w-full rounded-[8px] border border-[rgba(24,24,24,0.12)] bg-[#FFFFFF] px-4 text-[14px] text-[#181818] placeholder:text-[#6A6A6A] focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2">
                {(['private', 'public'] as const).map((opt) => {
                  const selected = visibility === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setVisibility(opt)}
                      className={`h-9 flex-1 rounded-full text-[14px] font-medium transition-colors duration-150 ${
                        selected
                          ? 'bg-[#1D4ED8] text-[#FFFFFF]'
                          : 'bg-[#F5F5F7] text-[#6A6A6A] hover:text-[#181818]'
                      }`}
                    >
                      {opt === 'private' ? '仅私密' : '公开展示'}
                    </button>
                  );
                })}
              </div>

              {errorMessage && (
                <p role="alert" className="text-[14px] text-[#DC2626]">
                  {errorMessage}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting || name.trim().length === 0}
                data-testid="create-collection-submit"
                className="inline-flex h-11 w-full items-center justify-center rounded-[8px] bg-[#1D4ED8] px-4 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#1E40AF] disabled:opacity-60"
              >
                {submitting ? '创建中…' : '创建合集'}
              </button>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
