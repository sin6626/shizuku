import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import { Suspense, lazy, useCallback, useMemo, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useOfferLightboxFeed } from '../lib/lightbox-context';
import type { LightboxRouteState, RectBox } from '../lib/lightbox-math';
import type { MorePages } from '../lib/use-more-pages';
import type { ViewMode } from '../lib/view-mode';
import { CollectionLead, CollectionOpening } from './CollectionOpening';
import { Colophon } from './Colophon';
import { ErrorState } from './ErrorState';
import { LoadMore } from './LoadMore';
import { WallRows } from './WallRows';
import { WaterCanvas } from './WaterCanvas';
import { WallTile } from './WallTile';

const HallView = lazy(() => import('./HallView').then((mod) => ({ default: mod.HallView })));
const IndexView = lazy(() => import('./IndexView').then((mod) => ({ default: mod.IndexView })));

export interface PublicGalleryContentProps {
  readonly viewMode: ViewMode;
  readonly items: readonly PublicMediaDTO[];
  /** Every picture the feed holds, loaded or not. */
  readonly total: number;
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
  /** Who keeps the wall, for its last page; null when nobody has signed it. */
  readonly keeper?: string | null;
  readonly ariaLabel: string;
  readonly testId: string;
}

/**
 * The pictures of a public page in the chosen way of hanging. The wall hangs on moving water; the hall stands on a
 * thin sheet of it under its horizon; the index has none.
 */
export function PublicGalleryContent(props: PublicGalleryContentProps) {
  return (
    <>
      {props.viewMode === 'wall' && <WaterCanvas kind="wall" />}
      {props.viewMode === 'hall' && <WaterCanvas kind="floor" />}
      <PublicGalleryBody {...props} />
    </>
  );
}

function PublicGalleryBody({
  viewMode,
  items,
  total,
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
  keeper = null,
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

  useOfferLightboxFeed({
    items: hung,
    total,
    hasMore: more.hasMore,
    error: more.error,
    load: more.load,
  });

  const openLightbox = useCallback(
    (selected: PublicMediaDTO, originRect: RectBox | null) => {
      const state: LightboxRouteState = {
        backgroundLocation: location,
        items: hung,
        total,
        initialIndex: Math.max(0, hung.findIndex((entry) => entry.id === selected.id)),
        originRect: originRect ?? undefined,
        triggerMediaId: selected.id,
      };
      navigate(`/m/${encodeURIComponent(selected.id)}`, { state });
    },
    [hung, location, navigate, total],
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

  // Once every picture is in, the wall ends on its own last page; a search ends where its findings do
  const tail = (
    <>
      <LoadMore pages={more} />
      {!more.hasMore && !hasFilters && <Colophon items={hung} keeper={keeper} view={viewMode} />}
    </>
  );
  const shared = { ariaLabel, testId, onOpenLightbox: openLightbox };
  // A collection opens with its own name; the whole wall opens straight onto its pictures
  const lead = introduced ? <CollectionLead collection={introduced} onActionError={onTileActionError} /> : null;

  if (viewMode !== 'wall') {
    return (
      <>
        {banner}
        <Suspense fallback={null}>
          {viewMode === 'hall' ? (
            <HallView {...shared} items={items} total={total} lead={lead} tail={tail} />
          ) : (
            // Like works in a catalogue, drops are numbered within the list on show, the same way the viewer counts them
            <IndexView
              {...shared}
              items={items}
              total={total}
              lead={lead}
              tail={tail}
            />
          )}
        </Suspense>
      </>
    );
  }

  const wall = (pictures: readonly PublicMediaDTO[]) => (
    <WallRows {...shared} items={pictures} onActionError={onTileActionError} />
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
