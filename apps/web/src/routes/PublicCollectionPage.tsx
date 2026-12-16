import type { PublicCollectionDTO, PublicMediaDTO, PublicOwnerDTO } from '@shizuku/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';

import { BareWall, NoMatchNotice } from '../components/Notice';
import { PublicGalleryContent } from '../components/PublicGalleryContent';
import { PublicTopBar } from '../components/PublicTopBar';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { FEED_PAGE_SIZE } from '../lib/gallery-layout';
import { formatPublicSearchInput, type ParsedPublicSearch } from '../lib/search';
import { markArrival } from '../lib/arrival-sweep';
import { useMorePages } from '../lib/use-more-pages';
import { useSuggestedTags } from '../lib/use-suggested-tags';
import { useViewMode } from '../lib/view-mode';
import { NotFoundPage } from './NotFoundPage';

const PAGE_LIMIT = FEED_PAGE_SIZE;

export function PublicCollectionPage() {
  const { slug = '' } = useParams();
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
  const [collection, setCollection] = useState<PublicCollectionDTO | null>(null);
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
  const [notFound, setNotFound] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  /** What `items` answers, so an empty result is never blamed on a request still on its way. */
  const [answered, setAnswered] = useState<(ParsedPublicSearch & { readonly slug: string }) | null>(
    null,
  );
  const [collectionsReloadTick, setCollectionsReloadTick] = useState(0);
  const [detailReloadTick, setDetailReloadTick] = useState(0);

  const { startAfter, ...more } = useMorePages(
    items,
    setItems,
    useCallback(
      (cursor: string, signal: AbortSignal) =>
        apiClient.public.collectionDetail(
          slug,
          { q: query || undefined, tag: tag || undefined, cursor, limit: PAGE_LIMIT },
          signal,
        ),
      [query, slug, tag],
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
          setCollectionsError(formatApiErrorMessage(err, '合集导航加载失败，请重试'));
        }
      });
    return () => controller.abort();
  }, [collectionsReloadTick]);

  useEffect(() => {
    const controller = new AbortController();
    setNotFound(false);
    setDetailError(null);
    apiClient.public
      .collectionDetail(
        slug,
        {
          q: query || undefined,
          tag: tag || undefined,
          limit: PAGE_LIMIT,
        },
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) {
          setCollection(res.collection);
          setItems(res.items);
          setTotal(res.total);
          setAnswered({ slug, q: query, tag });
          startAfter(res.nextCursor);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 404) {
          setNotFound(true);
          return;
        }
        setDetailError(formatApiErrorMessage(err, '公开合集加载失败，请稍后重试'));
      });
    return () => controller.abort();
  }, [slug, query, tag, startAfter, detailReloadTick]);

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

  const handleRetryDetail = useCallback(() => {
    setDetailReloadTick((prev) => prev + 1);
    if (collectionsError) {
      setCollectionsReloadTick((prev) => prev + 1);
    }
  }, [collectionsError]);

  const suggestedTags = useSuggestedTags(items, hasFilters);
  const thumbs = useMemo(() => items.slice(0, 5).map((item) => item.thumbUrl), [items]);
  const searched = Boolean(answered?.q || answered?.tag);

  if (notFound) {
    return <NotFoundPage />;
  }

  return (
    <div data-testid="public-collection-page" data-view={viewMode} className="sz-page min-h-screen">
      <PublicTopBar
        collections={collections}
        activeSlug={slug}
        searchQuery={query}
        searchTag={tag}
        wallCount={wallCount}
        owner={owner}
        seen={total > 0 ? Math.min(1, items.length / total) : 0}
        thumbs={thumbs}
        found={searched ? `${total} 张` : null}
        suggestedTags={suggestedTags}
        bare={answered?.slug === slug && !searched && !hasFilters && items.length === 0}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        onSearch={updateFilters}
      />
      <PublicGalleryContent
        viewMode={viewMode}
        items={items}
        total={total}
        collection={collection?.slug === slug ? collection : null}
        emptyNotice={
          answered?.slug !== slug ? null : answered.q || answered.tag ? (
            <NoMatchNotice
              title={`这里没有「${formatPublicSearchInput(answered)}」`}
              resetLabel="清空搜索"
              onReset={() => updateFilters({})}
              testId="public-empty-state"
            />
          ) : (
            <BareWall
              title="这个合集还没有图"
              action={
                <Link to="/" data-testid="notice-action" className="sz-btn">
                  返回全部
                </Link>
              }
            />
          )
        }
        more={more}
        loadError={detailError}
        bannerError={collectionsError ?? actionError}
        onRetryMain={handleRetryDetail}
        onRetryBanner={
          collectionsError ? () => setCollectionsReloadTick((prev) => prev + 1) : undefined
        }
        onDismissBanner={actionError ? () => setActionError(null) : undefined}
        onTileActionError={setActionError}
        hasFilters={hasFilters}
        ariaLabel={collection?.name ?? '公开合集'}
        testId="collection-masonry"
      />
    </div>
  );
}
