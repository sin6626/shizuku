import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import { Suspense, lazy, useCallback, useMemo, type ReactNode } from 'react';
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

  const introduced = hasFilters ? null : collection;
  /** The order the pictures hang in, which is also the order the viewer turns them in. */
  const hung = useMemo(() => {
    const cover =
      viewMode === 'wall' && introduced
        ? items.find((item) => item.thumbUrl === introduced.coverThumbUrl)
        : undefined;
    return cover ? [cover, ...items.filter((item) => item !== cover)] : items;
  }, [introduced, items, viewMode]);

  const openLightbox = useCallback(
    (selected: PublicMediaDTO, originRect: RectBox | null) => {
      const state: LightboxRouteState = {
        backgroundLocation: location,
        items: hung,
        hasMore: more.hasMore,
        initialIndex: Math.max(0, hung.findIndex((entry) => entry.id === selected.id)),
        originRect: originRect ?? undefined,
        triggerMediaId: selected.id,
      };
      navigate(`/m/${encodeURIComponent(selected.id)}`, { state });
    },
    [hung, location, more.hasMore, navigate],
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

  const wall = (pictures: readonly PublicMediaDTO[]) => (
    <SpreadView {...shared} items={pictures} onActionError={onTileActionError} />
  );

  return (
    <main className="sz-wall">
      {banner}
      {introduced ? (
        <CollectionOpening
          collection={introduced}
          items={hung}
          onActionError={onTileActionError}
          renderTile={(item, renderedWidth) => (
            <WallTile
              item={item}
              renderedWidth={renderedWidth}
              eager
              onActionError={onTileActionError}
              onOpenLightbox={openLightbox}
            />
          )}
        >
          {wall}
        </CollectionOpening>
      ) : (
        wall(hung)
      )}
      {tail}
    </main>
  );
}
