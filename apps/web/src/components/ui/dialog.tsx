import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { X } from 'kubai-icons-react/line';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, type ReactNode, type RefObject } from 'react';

import { SPRINGS, springOrFade, useReducedMotionFlag } from '../../lib/motion';
import { Icon } from '../Icon';

export interface DialogProps {
  readonly open: boolean;
  /** Asked to close: Esc, the backdrop or the close button. Ignored while `busy`. */
  readonly onClose: () => void;
  readonly title: string;
  readonly children: ReactNode;
  /** A question that must be answered: role `alertdialog`. */
  readonly alert?: boolean;
  readonly busy?: boolean;
  readonly initialFocus?: RefObject<HTMLElement | null>;
  /** On the full-screen layer that disappears once the dialog is gone. */
  readonly testId?: string;
  /** On the white panel itself. */
  readonly panelTestId?: string;
  readonly size?: 'sm' | 'md' | 'lg';
}

/**
 * Base UI dialog with a Motion spring: focus is trapped and handed back, the page behind stops
 * scrolling, and the panel rises out of a sky-tinted haze. Esc is taken here first so a dialog
 * never also clears a selection or closes the lightbox underneath it.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  alert = false,
  busy = false,
  initialFocus,
  testId,
  panelTestId,
  size = 'sm',
}: DialogProps) {
  const reduced = useReducedMotionFlag();

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      // Esc while an input method is composing only cancels the candidate, never the dialog
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, onClose, open]);

  return (
    <BaseDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) {
          onClose();
        }
      }}
    >
      <AnimatePresence>
        {open && (
          <BaseDialog.Portal keepMounted>
            <BaseDialog.Backdrop
              className="sz-backdrop"
              render={
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reduced ? 0.15 : 0.24, ease: 'easeOut' }}
                />
              }
            />
            <BaseDialog.Viewport className="sz-dialog-viewport" data-testid={testId}>
              <BaseDialog.Popup
                role={alert ? 'alertdialog' : 'dialog'}
                initialFocus={initialFocus}
                data-testid={panelTestId}
                data-size={size}
                className="sz-dialog"
                render={
                  <motion.div
                    initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 16 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={
                      reduced
                        ? { opacity: 0 }
                        : { opacity: 0, scale: 0.97, y: 8, transition: { duration: 0.16, ease: 'easeIn' } }
                    }
                    transition={springOrFade(SPRINGS.dialog, reduced)}
                  />
                }
              >
                <header className="sz-dialog-head">
                  <BaseDialog.Title className="sz-dialog-title">{title}</BaseDialog.Title>
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={busy}
                    aria-label="关闭"
                    className="sz-icon-btn"
                  >
                    <Icon icon={X} />
                  </button>
                </header>
                <div className="sz-dialog-body">{children}</div>
              </BaseDialog.Popup>
            </BaseDialog.Viewport>
          </BaseDialog.Portal>
        )}
      </AnimatePresence>
    </BaseDialog.Root>
  );
}

export function DialogDescription({ children }: { readonly children: ReactNode }) {
  return <BaseDialog.Description className="sz-dialog-text">{children}</BaseDialog.Description>;
}

export function DialogActions({ children }: { readonly children: ReactNode }) {
  return <div className="sz-dialog-actions">{children}</div>;
}
