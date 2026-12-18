import type { PublicCollectionDTO, PublicMediaDTO, PublicOwnerDTO } from '@shizuku/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

import { BareWall, NoMatchNotice } from '../components/Notice';
import { PublicGalleryContent } from '../components/PublicGalleryContent';
import { Masthead } from '../components/Masthead';
import { PublicTopBar } from '../components/PublicTopBar';
import { apiClient, formatApiErrorMessage } from '../lib/api';
import { FEED_PAGE_SIZE } from '../lib/gallery-layout';
import { formatPublicSearchInput, type ParsedPublicSearch } from '../lib/search';
import { markArrival } from '../lib/arrival-sweep';
import { useMorePages } from '../lib/use-more-pages';
import { useSuggestedTags } from '../lib/use-suggested-tags';
import { useViewMode } from '../lib/view-mode';

const PAGE_LIMIT = FEED_PAGE_SIZE;

export function PublicWallPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const tag = searchParams.get('tag') ?? '';
  const hasFilters = query.length > 0 || tag.length > 0;
  const [viewMode, setViewMode] = useViewMode();

  const [collections, setCollections] = useState<PublicCollectionDTO[]>([]);
  const [wallCount, setWallCount] = useState<number | null>(null);
  const [owner, setOwner] = useState<PublicOwnerDTO | null>(null);
  const [collectionsError, setCollectionsError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [items, setItems] = useState<PublicMediaDTO[]>([]);
  // The first pictures to arrive start the first screen's colour sweep; marked while rendering them, so every
  // picture measures its turn against this arrival when it mounts
  const arrived = useRef(false);
  if (!arrived.current && items.length > 0) {
    arrived.current = true;
    markArrival();
  }
  /** Every picture the current query matches, loaded or not. */
  const [total, setTotal] = useState(0);
  const [wallError, setWallError] = useState<string | null>(null);
  /** The search `items` answers, so an empty result is never blamed on a search still on its way. */
  const [answered, setAnswered] = useState<ParsedPublicSearch | null>(null);
  const [collectionsReloadTick, setCollectionsReloadTick] = useState(0);
  const [wallReloadTick, setWallReloadTick] = useState(0);

  const { startAfter, ...more } = useMorePages(
    items,
    setItems,
    useCallback(
      (cursor: string, signal: AbortSignal) =>
        apiClient.public.wall(
          { q: query || undefined, tag: tag || undefined, cursor, limit: PAGE_LIMIT },
          signal,
        ),
      [query, tag],
    ),
  );

  useEffect(() => {
    const controller = new AbortController();
    setCollectionsError(null);
    apiClient.public
      .collections(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setCollections(res.items);
          setWallCount(res.wallCount);
          setOwner(res.owner);
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setCollectionsError(formatApiErrorMessage(err, '合集列表加载失败，请重试'));
        }
      });
    return () => controller.abort();
  }, [collectionsReloadTick]);

  useEffect(() => {
    const controller = new AbortController();
    setWallError(null);
    apiClient.public
      .wall(
        {
          q: query || undefined,
          tag: tag || undefined,
          limit: PAGE_LIMIT,
        },
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) {
          setItems(res.items);
          setTotal(res.total);
          setAnswered({ q: query, tag });
          startAfter(res.nextCursor);
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setWallError(formatApiErrorMessage(err, '公开图墙加载失败，请稍后重试'));
        }
      });
    return () => controller.abort();
  }, [query, tag, startAfter, wallReloadTick]);

  const updateFilters = useCallback(
    (next: ParsedPublicSearch) => {
      const params: Record<string, string> = {};
      if (next.q) {
        params.q = next.q;
      }
      if (next.tag) {
        params.tag = next.tag;
      }
      setSearchParams(params, { replace: true });
    },
    [setSearchParams],
  );

  const handleRetryWall = useCallback(() => {
    setWallReloadTick((prev) => prev + 1);
    if (collectionsError) {
      setCollectionsReloadTick((prev) => prev + 1);
    }
  }, [collectionsError]);

  const suggestedTags = useSuggestedTags(items, hasFilters);
  const searched = Boolean(answered?.q || answered?.tag);

  return (
    <div data-testid="public-wall-page" data-view={viewMode} className="sz-page min-h-screen">
      <PublicTopBar
        collections={collections}
        activeSlug={null}
        searchQuery={query}
        searchTag={tag}
        wallCount={wallCount}
        seen={total > 0 ? Math.min(1, items.length / total) : 0}
        found={searched ? `${total} 张` : null}
        suggestedTags={suggestedTags}
        bare={answered !== null && !searched && !hasFilters && items.length === 0}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        onSearch={updateFilters}
      />
      <PublicGalleryContent
        viewMode={viewMode}
        items={items}
        total={total}
        emptyNotice={
          !answered ? null : answered.q || answered.tag ? (
            <NoMatchNotice
              title={`没有找到「${formatPublicSearchInput(answered)}」`}
              resetLabel="清空搜索"
              onReset={() => updateFilters({})}
              testId="public-empty-state"
            />
          ) : (
            <BareWall title="墙上还没有图" />
          )
        }
        more={more}
        loadError={wallError}
        bannerError={collectionsError ?? actionError}
        onRetryMain={handleRetryWall}
        onRetryBanner={
          collectionsError ? () => setCollectionsReloadTick((prev) => prev + 1) : undefined
        }
        onDismissBanner={actionError ? () => setActionError(null) : undefined}
        onTileActionError={setActionError}
        hasFilters={hasFilters}
        masthead={
          // Collections and the count come in one answer: until it is in, nobody is named; with collections, their names are the headline
          collections.length === 0 && wallCount !== null && owner !== null && (
            <Masthead count={wallCount} owner={owner} newest={items[0]?.createdAt ?? null} />
          )
        }
        keeper={owner?.name ?? null}
        ariaLabel="公开图墙"
        testId="public-masonry"
      />
    </div>
  );
}
