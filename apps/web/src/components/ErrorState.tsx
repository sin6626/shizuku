import { RotateCw, X } from 'lucide-react';

import { Icon } from './Icon';

export interface ErrorStateProps {
  readonly message: string;
  readonly onRetry: () => void;
  readonly compact?: boolean;
  readonly actionLabel?: string;
  readonly actionVariant?: 'retry' | 'dismiss';
}

export function ErrorState({
  message,
  onRetry,
  compact = false,
  actionLabel,
  actionVariant = 'retry',
}: ErrorStateProps) {
  const isDismiss = actionVariant === 'dismiss';
  const resolvedLabel = actionLabel ?? (isDismiss ? '关闭' : '重试');
  const ActionIcon = isDismiss ? X : RotateCw;

  if (compact) {
    return (
      <div
        role="alert"
        data-testid="error-banner"
        className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[8px] bg-[#F5F5F7] px-4 py-3 text-[14px]"
      >
        <span className="text-[#DC2626]">{message}</span>
        <button
          type="button"
          onClick={onRetry}
          data-testid={isDismiss ? 'dismiss-banner-button' : 'retry-button'}
          className="inline-flex h-8 items-center gap-2 rounded-[8px] px-3 text-[14px] font-medium text-[#1D4ED8] hover:bg-[rgba(29,78,216,0.08)]"
        >
          <Icon icon={ActionIcon} />
          <span>{resolvedLabel}</span>
        </button>
      </div>
    );
  }

  return (
    <div
      role="alert"
      data-testid="error-state"
      className="flex min-h-[48vh] flex-col items-center justify-center gap-4 px-6 text-center"
    >
      <p className="text-[14px] text-[#DC2626]">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        data-testid="retry-button"
        className="inline-flex h-10 items-center justify-center gap-2 rounded-[8px] bg-[#1D4ED8] px-4 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#1E40AF]"
      >
        <Icon icon={ActionIcon} />
        <span>{resolvedLabel}</span>
      </button>
    </div>
  );
}
