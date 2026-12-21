import { Check, CircleAlert, LoaderCircle } from 'kubai-icons-react/line';
import { Toaster as SonnerToaster, toast } from 'sonner';

import { PHONE_QUERY, useMedia } from '../../lib/use-media';
import { Icon } from '../Icon';

/**
 * Lives once at the root. Toasts stack in the top right corner, under the top bar, so they never
 * cover the batch bar, a dialog's buttons or a token shown once; on a phone they hang from the top.
 * They can be swiped away and pause under the pointer. `data-toaster` marks them as reachable over
 * the viewer, which makes the rest of the page behind it inert: an undo offered there must work.
 */
export function Toaster() {
  const phone = useMedia(PHONE_QUERY);
  return (
    <div data-toaster>
      <SonnerToaster
        position={phone ? 'top-center' : 'top-right'}
        offset={{ top: 72, right: 24 }}
        mobileOffset={{ top: 68, left: 8, right: 8 }}
        gap={10}
        visibleToasts={3}
        toastOptions={{ unstyled: true }}
        style={{ '--width': '380px' } as React.CSSProperties}
      />
    </div>
  );
}

export type ToastKind = 'done' | 'busy' | 'error' | 'plain';

export interface NotifyOptions {
  /** The same id updates a toast in place, e.g. an upload going from busy to done. */
  readonly id?: string | number;
  readonly kind?: ToastKind;
  readonly message: string;
  /** The picture it is about. */
  readonly thumbUrl?: string;
  /** How that picture is loaded: a public one as a CORS request, so it comes from the cache (lib/public-image.ts). */
  readonly thumbCrossOrigin?: 'anonymous';
  /** 0..1, drawn as water rising along the bottom edge. */
  readonly progress?: number;
  /** One thing that can still be done about it. */
  readonly action?: { readonly label: string; readonly onClick: () => void };
  readonly duration?: number;
}

const KIND_ICON = { done: Check, busy: LoaderCircle, error: CircleAlert } as const;

/** Sonner positions, stacks and times the toast; what it looks like is ours. */
export function notify({
  id,
  kind = 'plain',
  message,
  thumbUrl,
  thumbCrossOrigin,
  progress,
  action,
  duration,
}: NotifyOptions): string | number {
  return toast.custom(
    (toastId) => (
      <div role="status" data-testid="toast" data-kind={kind} className="sz-toast">
        {thumbUrl ? (
          <img src={thumbUrl} alt="" crossOrigin={thumbCrossOrigin} />
        ) : kind !== 'plain' ? (
          <span className="sz-toast-icon">
            <Icon icon={KIND_ICON[kind]} />
          </span>
        ) : null}
        <span className="sz-toast-text">{message}</span>
        {action && (
          <button
            type="button"
            data-testid="toast-action"
            onClick={() => {
              toast.dismiss(toastId);
              action.onClick();
            }}
          >
            {action.label}
          </button>
        )}
        {progress !== undefined && (
          <span
            aria-hidden="true"
            className="sz-toast-level"
            style={{ transform: `scaleX(${Math.max(0.04, Math.min(1, progress))})` }}
          />
        )}
      </div>
    ),
    { id, duration: kind === 'busy' ? Number.POSITIVE_INFINITY : (duration ?? 3200) },
  );
}

export function dismissToast(id: string | number): void {
  toast.dismiss(id);
}
