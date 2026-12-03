import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import { Suspense, lazy, useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useLoadUntilShown } from '../lib/lightbox-context';
import type { LightboxRouteState, RectBox } from '../lib/lightbox-math';
import type { ViewMode } from '../lib/view-mode';
import { CollectionLead, CollectionOpening } from './CollectionOpening';
import { ErrorState } from './ErrorState';
import { SpreadView } from './SpreadView';
import { WallTile } from './WallTile';

const HallView = lazy(() => import('./HallView').then((mod) => ({ default: mod.HallView })));
const IndexView = lazy(() => import('./IndexView').then((mod) => ({ default: mod.IndexView })));

export interface PublicGalleryContentProps {
  readonly viewMode: ViewMode;
  readonly items: readonly PublicMediaDTO[];
  /** Set on `/c/:slug`; the collection introduces itself unless a filter is active. */
  readonly collection?: PublicCollectionDTO | null;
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
  readonly hasFilters: boolean;
  readonly emptyMessage: string;
  readonly emptySearchMessage: string;
  readonly ariaLabel: string;
  readonly testId: string;
}

export function PublicGalleryContent({
  viewMode,
  items,
  collection = null,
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
  hasFilters,
  emptyMessage,
  emptySearchMessage,
  ariaLabel,
  testId,
}: PublicGalleryContentProps) {
  const sentinelRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();

  const openLightbox = useCallback(
    (selected: PublicMediaDTO, originRect: RectBox | null) => {
      const state: LightboxRouteState = {
        backgroundLocation: location,
        items,
        initialIndex: Math.max(0, items.findIndex((entry) => entry.id === selected.id)),
        originRect: originRect ?? undefined,
        triggerMediaId: selected.id,
      };
      navigate(`/m/${encodeURIComponent(selected.id)}`, { state });
    },
    [items, location, navigate],
  );

  useEffect(() => {
    const target = sentinelRef.current;
    if (!hasMore || loadingMore || loadError || loadMoreError || !target) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      { rootMargin: '600px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loadError, loadMoreError, onLoadMore, viewMode, items.length]);

  useLoadUntilShown(items, hasMore && !loadingMore && !loadMoreError ? onLoadMore : null);

  if (loadError) {
    return <ErrorState message={loadError} onRetry={onRetryMain} />;
  }

  const banner = bannerError && (
    <ErrorState
      compact
      message={bannerError}
      actionVariant={onRetryBanner ? 'retry' : 'dismiss'}
      onRetry={onRetryBanner ?? onDismissBanner ?? onRetryMain}
    />
  );

  if (items.length === 0) {
    return (
      <>
        {banner}
        {!loading && (
          <p data-testid="public-empty-state" className="sz-empty">
            {hasFilters ? emptySearchMessage : emptyMessage}
          </p>
        )}
      </>
    );
  }

  const tail = (loadMoreError || hasMore) && (
    <div ref={sentinelRef} className="flex shrink-0 justify-center px-4 py-8">
      {loadMoreError ? (
        <ErrorState compact message={loadMoreError} onRetry={onLoadMore} />
      ) : (
        <button
          type="button"
          onClick={onLoadMore}
          disabled={loadingMore}
          data-testid="load-more-button"
          className="sz-btn"
        >
          {loadingMore ? '加载中…' : '加载更多'}
        </button>
      )}
    </div>
  );
  const shared = { ariaLabel, testId, onOpenLightbox: openLightbox };
  const introduced = hasFilters ? null : collection;
  const lead = introduced && (
    <CollectionLead collection={introduced} onActionError={onTileActionError} />
  );

  if (viewMode !== 'wall') {
    const View = viewMode === 'hall' ? HallView : IndexView;
    return (
      <>
        {banner}
        <Suspense fallback={null}>
          <View {...shared} items={items} lead={lead} tail={tail} />
        </Suspense>
      </>
    );
  }

  const cover = introduced
    ? (items.find((item) => item.thumbUrl === introduced.coverThumbUrl) ?? items[0]!)
    : null;

  return (
    <main className="sz-wall">
      {banner}
      {introduced && cover && (
        <CollectionOpening
          collection={introduced}
          cover={cover}
          onActionError={onTileActionError}
          renderCover={(renderedWidth) => (
            <WallTile
              item={cover}
              renderedWidth={renderedWidth}
              eager
              onActionError={onTileActionError}
              onOpenLightbox={openLightbox}
            />
          )}
        />
      )}
      <SpreadView
        {...shared}
        items={cover ? items.filter((item) => item !== cover) : items}
        onActionError={onTileActionError}
      />
      {tail}
    </main>
  );
}
