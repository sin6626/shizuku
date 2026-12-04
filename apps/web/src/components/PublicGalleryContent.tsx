import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import { Suspense, lazy, useCallback, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import type { LightboxRouteState, RectBox } from '../lib/lightbox-math';
import type { MorePages } from '../lib/use-more-pages';
import type { ViewMode } from '../lib/view-mode';
import { CollectionLead, CollectionOpening } from './CollectionOpening';
import { ErrorState } from './ErrorState';
import { LoadMore } from './LoadMore';
import { SpreadView } from './SpreadView';
import { WallTile } from './WallTile';

const HallView = lazy(() => import('./HallView').then((mod) => ({ default: mod.HallView })));
const IndexView = lazy(() => import('./IndexView').then((mod) => ({ default: mod.IndexView })));

export interface PublicGalleryContentProps {
  readonly viewMode: ViewMode;
  readonly items: readonly PublicMediaDTO[];
  /** Set on `/c/:slug`; the collection introduces itself unless a filter is active. */
  readonly collection?: PublicCollectionDTO | null;
  /** Shown when there are no pictures; null until the server has answered. */
  readonly emptyNotice: ReactNode;
  readonly more: MorePages;
  readonly loadError: string | null;
  readonly bannerError: string | null;
  readonly onRetryMain: () => void;
  readonly onDismissBanner?: () => void;
  readonly onRetryBanner?: () => void;
  readonly onTileActionError: (message: string) => void;
  readonly hasFilters: boolean;
  readonly ariaLabel: string;
  readonly testId: string;
}

export function PublicGalleryContent({
  viewMode,
  items,
  collection = null,
  emptyNotice,
  more,
  loadError,
  bannerError,
  onRetryMain,
  onDismissBanner,
  onRetryBanner,
  onTileActionError,
  hasFilters,
  ariaLabel,
  testId,
}: PublicGalleryContentProps) {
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
        {emptyNotice}
      </>
    );
  }

  const tail = <LoadMore pages={more} />;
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
