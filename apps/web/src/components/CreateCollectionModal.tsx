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
            className="fixed inset-0 bg-scrim"
          />

          <motion.div
            data-testid="create-collection-panel"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            transition={panelTransition}
            className="relative z-10 w-full max-w-[400px] rounded-dialog bg-surface p-6 shadow-float md:p-8"
          >
            <div className="mb-6 flex items-center justify-between gap-4">
              <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-ink">
                新建合集
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭"
                className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-tertiary hover:bg-mist hover:text-ink"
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
                  className="h-11 w-full rounded-control border border-edge bg-surface px-4 text-[14px] text-ink placeholder:text-ink-tertiary focus:border-accent focus:outline-none"
                />
              </div>

              <div role="group" aria-label="可见范围" className="sz-segments !ml-0 !flex">
                {(['private', 'public'] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    aria-pressed={visibility === opt}
                    onClick={() => setVisibility(opt)}
                    className="flex-1 justify-center"
                  >
                    {opt === 'private' ? '只有自己' : '公开展出'}
                  </button>
                ))}
              </div>

              {errorMessage && (
                <p role="alert" className="text-[14px] text-danger">
                  {errorMessage}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting || name.trim().length === 0}
                data-testid="create-collection-submit"
                className="inline-flex h-11 w-full items-center justify-center rounded-control bg-accent px-4 text-[14px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60"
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
