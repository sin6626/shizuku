import { useRef } from 'react';

import { Dialog, DialogActions, DialogDescription } from './ui/dialog';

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

/** A question with two answers. Focus starts on the safe one. */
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
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      alert
      busy={busy}
      initialFocus={cancelRef}
      testId="confirm-dialog"
      panelTestId="confirm-dialog-panel"
    >
      <DialogDescription>{description}</DialogDescription>
      {errorMessage && <p role="alert">{errorMessage}</p>}
      <DialogActions>
        <button
          ref={cancelRef}
          type="button"
          disabled={busy}
          onClick={onCancel}
          data-testid="confirm-dialog-cancel"
          className="sz-btn"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onConfirm}
          data-testid="confirm-dialog-confirm"
          data-tone={tone === 'danger' ? 'solid-danger' : 'primary'}
          className="sz-btn"
        >
          {busy ? '处理中…' : confirmLabel}
        </button>
      </DialogActions>
    </Dialog>
  );
}
