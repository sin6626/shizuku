import { RotateCw, X } from 'kubai-icons-react/line';

import { Icon } from './Icon';

export interface ErrorStateProps {
  readonly message: string;
  readonly onRetry: () => void;
  readonly compact?: boolean;
  readonly actionLabel?: string;
  readonly actionVariant?: 'retry' | 'dismiss';
  /** The retry is under way: the button says so and waits, and nothing around it moves. */
  readonly busy?: boolean;
}

export function ErrorState({
  message,
  onRetry,
  compact = false,
  actionLabel,
  actionVariant = 'retry',
  busy = false,
}: ErrorStateProps) {
  const isDismiss = actionVariant === 'dismiss';
  const resolvedLabel = actionLabel ?? (isDismiss ? '关闭' : '重试');
  const ActionIcon = isDismiss ? X : RotateCw;

  const button = (
    <button
      type="button"
      onClick={onRetry}
      disabled={busy}
      aria-busy={busy}
      data-testid={isDismiss ? 'dismiss-banner-button' : 'retry-button'}
      data-tone={compact ? undefined : 'primary'}
      className="sz-btn"
    >
      <Icon icon={ActionIcon} />
      {busy ? `${resolvedLabel}中` : resolvedLabel}
    </button>
  );

  if (compact) {
    return (
      <div
        role="alert"
        data-testid="error-banner"
        className="my-3 flex flex-wrap items-center justify-between gap-3 rounded-control bg-danger-soft py-2 pr-2 pl-4 text-danger"
      >
        <span>{message}</span>
        {button}
      </div>
    );
  }

  return (
    <div
      role="alert"
      data-testid="error-state"
      className="sz-error-state flex min-h-[48vh] w-full flex-col items-center justify-center gap-5 px-6 text-center"
    >
      <p className="text-[18px] font-medium">{message}</p>
      {button}
    </div>
  );
}
