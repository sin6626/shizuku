import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import { Check, Copy, ExternalLink, Link2, Loader2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { copyImageUrlToClipboard, copyTextToClipboard } from '../lib/clipboard';
import { formatFileSize, formatMimeLabel, sanitizeExternalUrl } from '../lib/lightbox-math';
import { ErrorState } from './ErrorState';
import { Icon } from './Icon';

export interface LightboxInspectorProps {
  readonly media: PublicMediaDTO;
  readonly collections: readonly PublicCollectionDTO[];
  readonly metaError?: string | null;
  readonly onRetryMeta?: () => void;
  readonly showPublicCopyLink?: boolean;
  /** Reserved for T12 authenticated admin actions (visibility toggle, notes, OCR, original download). */
  readonly adminSlot?: ReactNode;
  readonly onNavigateAway?: () => void;
}

const SECONDARY_BUTTON =
  'inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] bg-[#F5F5F7] px-4 text-[14px] font-medium whitespace-nowrap text-[#181818] transition duration-150 hover:bg-[rgba(24,24,24,0.09)] active:scale-[0.98]';

type CopyImageState = 'idle' | 'copying' | 'copied' | 'error';
type CopyLinkState = 'idle' | 'copied' | 'error';

export function LightboxInspector({
  media,
  collections,
  metaError,
  onRetryMeta,
  showPublicCopyLink = true,
  adminSlot,
  onNavigateAway,
}: LightboxInspectorProps) {
  const [copyImageState, setCopyImageState] = useState<CopyImageState>('idle');
  const [copyLinkState, setCopyLinkState] = useState<CopyLinkState>('idle');
  const [actionError, setActionError] = useState<string | null>(null);
  const imageTimerRef = useRef<number | null>(null);
  const linkTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopyImageState('idle');
    setCopyLinkState('idle');
    setActionError(null);
    return () => {
      if (imageTimerRef.current !== null) {
        window.clearTimeout(imageTimerRef.current);
      }
      if (linkTimerRef.current !== null) {
        window.clearTimeout(linkTimerRef.current);
      }
    };
  }, [media.id]);

  const handleCopyImage = async () => {
    if (copyImageState === 'copying') {
      return;
    }
    if (imageTimerRef.current !== null) {
      window.clearTimeout(imageTimerRef.current);
    }
    setActionError(null);
    setCopyImageState('copying');
    try {
      await copyImageUrlToClipboard(media.displayUrl);
      setCopyImageState('copied');
      imageTimerRef.current = window.setTimeout(() => {
        setCopyImageState('idle');
      }, 2000);
    } catch (err: unknown) {
      setCopyImageState('error');
      setActionError(err instanceof Error ? err.message : '复制图片失败，请稍后重试');
    }
  };

  const handleCopyLink = async () => {
    if (linkTimerRef.current !== null) {
      window.clearTimeout(linkTimerRef.current);
    }
    setActionError(null);
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const shareUrl = `${origin}/m/${encodeURIComponent(media.id)}`;
    try {
      await copyTextToClipboard(shareUrl);
      setCopyLinkState('copied');
      linkTimerRef.current = window.setTimeout(() => {
        setCopyLinkState('idle');
      }, 1800);
    } catch (err: unknown) {
      setCopyLinkState('error');
      setActionError(err instanceof Error ? err.message : '复制公开链接失败，请手动复制');
    }
  };

  const safeSourceUrl = sanitizeExternalUrl(media.sourceUrl);
  const hasPublicRelations = collections.length > 0 || media.tags.length > 0;

  return (
    <aside
      data-testid="lightbox-inspector"
      className="flex w-full flex-1 shrink-0 flex-col justify-between overscroll-contain border-t border-[rgba(24,24,24,0.08)] bg-[#FFFFFF] px-6 pt-8 pb-[calc(32px+env(safe-area-inset-bottom))] lg:h-full lg:w-[340px] lg:overflow-y-auto lg:border-t-0 lg:border-l lg:px-8 lg:py-10"
    >
      <div className="space-y-8">
        {/* Title & technical metadata (tabular-nums) */}
        <div className="space-y-2">
          {media.title && (
            <h1
              data-testid="lightbox-title"
              className="break-words text-[18px] font-semibold leading-snug tracking-[-0.015em] text-[#181818]"
            >
              {media.title}
            </h1>
          )}
          <p
            data-testid="lightbox-tech-meta"
            className="tabular-nums text-[14px] text-[#6A6A6A]"
          >
            {media.width} × {media.height} · {formatMimeLabel(media.mimeType)} ·{' '}
            {formatFileSize(media.sizeBytes)}
          </p>
        </div>

        {/* Visitor actions: 2-up on narrow screens, stacked in the 340px rail */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
          <button
            type="button"
            onClick={handleCopyImage}
            disabled={copyImageState === 'copying'}
            data-testid="lightbox-copy-image-btn"
            data-copy-state={copyImageState}
            className={`inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] bg-[#1D4ED8] px-4 text-[14px] font-medium whitespace-nowrap text-[#FFFFFF] transition duration-150 hover:bg-[#1E40AF] active:scale-[0.98] disabled:opacity-70 ${
              showPublicCopyLink ? '' : 'col-span-2 lg:col-span-1'
            }`}
          >
            <Icon
              icon={
                copyImageState === 'copying'
                  ? Loader2
                  : copyImageState === 'copied'
                    ? Check
                    : Copy
              }
              className={copyImageState === 'copying' ? 'animate-spin' : undefined}
            />
            <span>
              {copyImageState === 'copying'
                ? '正在复制…'
                : copyImageState === 'copied'
                  ? '已复制图片'
                  : '复制图片'}
            </span>
          </button>

          {showPublicCopyLink && (
            <button
              type="button"
              onClick={handleCopyLink}
              data-testid="lightbox-copy-link-btn"
              data-copy-state={copyLinkState}
              className={SECONDARY_BUTTON}
            >
              <Icon icon={copyLinkState === 'copied' ? Check : Link2} />
              <span>{copyLinkState === 'copied' ? '已复制链接' : '复制公开链接'}</span>
            </button>
          )}

          {safeSourceUrl && (
            <a
              href={safeSourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="lightbox-source-link"
              className={`${SECONDARY_BUTTON} col-span-2 lg:col-span-1`}
            >
              <Icon icon={ExternalLink} />
              <span>来源链接</span>
            </a>
          )}

          {actionError && (
            <div
              role="alert"
              data-testid="lightbox-action-error"
              className="col-span-2 flex items-start justify-between gap-2 lg:col-span-1 rounded-[8px] bg-[#F5F5F7] px-3 py-2 text-[14px] text-[#DC2626]"
            >
              <span className="min-w-0 flex-1 break-words">{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                aria-label="关闭错误提示"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] text-[#6A6A6A] hover:bg-[rgba(24,24,24,0.06)] hover:text-[#181818]"
              >
                <Icon icon={X} />
              </button>
            </div>
          )}
        </div>

        {/* Public collections & tags */}
        {metaError && onRetryMeta && (
          <ErrorState compact message={metaError} onRetry={onRetryMeta} />
        )}

        {hasPublicRelations && (
          <div className="space-y-4">
            {collections.length > 0 && (
              <div data-testid="lightbox-collections" className="flex flex-wrap gap-2">
                {collections.map((col) => (
                  <Link
                    key={col.id}
                    to={`/c/${encodeURIComponent(col.slug)}`}
                    onClick={onNavigateAway}
                    className="rounded-full bg-[rgba(29,78,216,0.08)] px-3 py-1 text-[14px] font-medium leading-6 text-[#1D4ED8] transition-colors duration-150 hover:bg-[rgba(29,78,216,0.14)]"
                  >
                    {col.name}
                  </Link>
                ))}
              </div>
            )}

            {media.tags.length > 0 && (
              <div data-testid="lightbox-tags" className="flex flex-wrap gap-2">
                {media.tags.map((tag) => (
                  <Link
                    key={tag}
                    to={`/?tag=${encodeURIComponent(tag)}`}
                    onClick={onNavigateAway}
                    className="rounded-full bg-[#F5F5F7] px-3 py-1 text-[14px] leading-6 text-[#6A6A6A] transition-colors duration-150 hover:bg-[rgba(24,24,24,0.09)] hover:text-[#181818]"
                  >
                    #{tag}
                  </Link>
                ))}
              </div>
            )}

          </div>
        )}

        {/* Reserved slot for T12 authenticated admin controls */}
        {adminSlot && <div data-testid="lightbox-admin-slot">{adminSlot}</div>}
      </div>
    </aside>
  );
}
