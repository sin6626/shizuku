import type { PublicMediaDTO } from '@shizuku/shared';
import { X } from 'lucide-react';
import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';

import type { LightboxRouteState, RectBox } from '../lib/lightbox-math';
import { ErrorState } from './ErrorState';
import { Icon } from './Icon';
import { MasonryGrid } from './MasonryGrid';
import { PublicMasonryTile } from './PublicMasonryTile';

export interface PublicGalleryContentProps {
  readonly items: readonly PublicMediaDTO[];
  readonly loading: boolean;
  readonly loadingMore: boolean;
  readonly hasMore: boolean;
  readonly loadError: string | null;
  readonly loadMoreError: string | null;
  readonly bannerError: string | null;
  readonly onRetryMain: () => void;
  readonly onLoadMore: () => void;
  readonly onDismissBanner?: () => void;
  readonly onRetryBanner?: () => void;
  readonly onTileActionError: (message: string) => void;
  readonly activeQuery: string;
  readonly activeTag: string;
  readonly onClearTag: () => void;
  readonly emptyMessage: string;
  readonly emptySearchMessage: string;
  readonly ariaLabel: string;
  readonly testId?: string;
}

export function PublicGalleryContent({
  items,
  loading,
  loadingMore,
  hasMore,
  loadError,
  loadMoreError,
  bannerError,
  onRetryMain,
  onLoadMore,
  onDismissBanner,
  onRetryBanner,
  onTileActionError,
  activeQuery,
  activeTag,
  onClearTag,
  emptyMessage,
  emptySearchMessage,
  ariaLabel,
  testId,
}: PublicGalleryContentProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();

  const handleOpenLightbox = useCallback(
    (selectedItem: PublicMediaDTO, originRect: RectBox) => {
      const initialIndex = items.findIndex((entry) => entry.id === selectedItem.id);
      const state: LightboxRouteState = {
        backgroundLocation: location,
        items,
        initialIndex: initialIndex >= 0 ? initialIndex : 0,
        originRect,
        triggerMediaId: selectedItem.id,
      };
      navigate(`/m/${encodeURIComponent(selectedItem.id)}`, { state });
    },
    [items, location, navigate],
  );

  useEffect(() => {
    if (!hasMore || loadingMore || loadError || loadMoreError) {
      return;
    }
    const target = sentinelRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      { rootMargin: '400px 0px' },
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loadError, loadMoreError, onLoadMore]);

  const hasFilters = activeQuery.length > 0 || activeTag.length > 0;

  return (
    <>
      {!loadError && bannerError && (
        <ErrorState
          compact
          message={bannerError}
          actionVariant={onRetryBanner ? 'retry' : onDismissBanner ? 'dismiss' : 'retry'}
          actionLabel={onRetryBanner ? '重试' : onDismissBanner ? '关闭' : '重试'}
          onRetry={onRetryBanner ?? onDismissBanner ?? onRetryMain}
        />
      )}

      {activeTag && !loadError && (
        <button
          type="button"
          onClick={onClearTag}
          data-testid="active-tag-chip"
          aria-label={`清除标签筛选 ${activeTag}`}
          className="mb-6 flex h-8 w-fit items-center gap-1 rounded-full bg-[rgba(29,78,216,0.08)] pr-1 pl-3 text-[14px] font-medium text-[#1D4ED8] hover:bg-[rgba(29,78,216,0.14)]"
        >
          <span>#{activeTag}</span>
          <Icon icon={X} />
        </button>
      )}

      {loadError ? (
        <ErrorState message={loadError} onRetry={onRetryMain} />
      ) : items.length > 0 ? (
        <>
          <MasonryGrid
            items={items}
            ariaLabel={ariaLabel}
            testId={testId}
            renderItem={(item) => (
              <PublicMasonryTile
                item={item}
                onActionError={onTileActionError}
                onOpenLightbox={handleOpenLightbox}
              />
            )}
          />

          {loadMoreError && (
            <div className="mt-8">
              <ErrorState compact message={loadMoreError} onRetry={onLoadMore} />
            </div>
          )}

          {hasMore && !loadMoreError && (
            <div ref={sentinelRef} className="mt-8 flex justify-center">
              <button
                type="button"
                onClick={onLoadMore}
                disabled={loadingMore}
                data-testid="load-more-button"
                className="inline-flex h-10 items-center justify-center rounded-[8px] bg-[#F5F5F7] px-5 text-[14px] font-medium text-[#181818] hover:bg-[rgba(24,24,24,0.09)] disabled:opacity-60"
              >
                {loadingMore ? '加载中…' : '加载更多'}
              </button>
            </div>
          )}
        </>
      ) : !loading ? (
        <div
          data-testid="public-empty-state"
          className="flex min-h-[48vh] flex-col items-center justify-center text-center"
        >
          <p className="text-[14px] text-[#6A6A6A]">
            {hasFilters ? emptySearchMessage : emptyMessage}
          </p>
        </div>
      ) : null}
    </>
  );
}
