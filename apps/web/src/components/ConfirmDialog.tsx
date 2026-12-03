import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef } from 'react';

import { createPanelTransition, useReducedMotionFlag } from '../lib/motion';
import { Icon } from './Icon';

export interface ConfirmDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly tone?: 'danger' | 'primary';
  readonly busy?: boolean;
  readonly errorMessage?: string | null;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = '取消',
  tone = 'danger',
  busy = false,
  errorMessage = null,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const reducedMotion = useReducedMotionFlag();
  const panelTransition = createPanelTransition(reducedMotion);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    requestAnimationFrame(() => cancelBtnRef.current?.focus({ preventScroll: true }));

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      requestAnimationFrame(() => prevFocused?.focus({ preventScroll: true }));
    };
  }, [busy, onCancel, open]);

  return (
    <AnimatePresence>
      {open && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label={title}
          data-testid="confirm-dialog"
          className="fixed inset-0 z-[60] flex items-center justify-center p-4"
        >
          <motion.button
            type="button"
            aria-label="关闭确认窗口"
            disabled={busy}
            onClick={onCancel}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={panelTransition}
            className="fixed inset-0 bg-scrim"
          />

          <motion.div
            data-testid="confirm-dialog-panel"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            transition={panelTransition}
            className="relative z-10 w-full max-w-[400px] rounded-dialog bg-surface p-6 shadow-float md:p-8"
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-ink">
                {title}
              </h2>
              <button
                type="button"
                onClick={onCancel}
                disabled={busy}
                aria-label="关闭"
                className="inline-flex h-8 w-8 items-center justify-center rounded-control text-ink-tertiary hover:bg-mist hover:text-ink disabled:opacity-50"
              >
                <Icon icon={X} />
              </button>
            </div>

            <p className="text-[14px] leading-relaxed text-ink-tertiary">{description}</p>

            {errorMessage && (
              <p role="alert" className="mt-4 text-[14px] text-danger">
                {errorMessage}
              </p>
            )}

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                ref={cancelBtnRef}
                type="button"
                disabled={busy}
                onClick={onCancel}
                data-testid="confirm-dialog-cancel"
                className="inline-flex h-10 items-center justify-center rounded-control bg-mist px-4 text-[14px] font-medium text-ink hover:bg-fill disabled:opacity-60"
              >
                {cancelLabel}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onConfirm}
                data-testid="confirm-dialog-confirm"
                className={`inline-flex h-10 items-center justify-center rounded-control px-4 text-[14px] font-medium text-on-accent disabled:opacity-60 ${
                  tone === 'danger'
                    ? 'bg-danger hover:opacity-90'
                    : 'bg-accent hover:bg-accent-hover'
                }`}
              >
                {busy ? '处理中…' : confirmLabel}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
