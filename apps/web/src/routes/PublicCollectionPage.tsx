import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';

import { PublicGalleryContent } from '../components/PublicGalleryContent';
import { PublicTopBar } from '../components/PublicTopBar';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import type { ParsedPublicSearch } from '../lib/search';
import { NotFoundPage } from './NotFoundPage';

const PAGE_LIMIT = 40;

function mergeUniqueMedia(
  previous: readonly PublicMediaDTO[],
  incoming: readonly PublicMediaDTO[],
): PublicMediaDTO[] {
  const seen = new Set(previous.map((item) => item.id));
  const merged = [...previous];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

export function PublicCollectionPage() {
  const { slug = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const tag = searchParams.get('tag') ?? '';

  const [collections, setCollections] = useState<PublicCollectionDTO[]>([]);
  const [collectionsError, setCollectionsError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [collection, setCollection] = useState<PublicCollectionDTO | null>(null);
  const [items, setItems] = useState<PublicMediaDTO[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [collectionsReloadTick, setCollectionsReloadTick] = useState(0);
  const [detailReloadTick, setDetailReloadTick] = useState(0);
  const loadMoreAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setCollectionsError(null);
    apiClient.public
      .collections(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setCollections(res.items);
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
    loadMoreAbortRef.current?.abort();
    loadMoreAbortRef.current = null;
    setLoadingMore(false);

    const controller = new AbortController();
    setLoading(true);
    setNotFound(false);
    setDetailError(null);
    setLoadMoreError(null);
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
          setNextCursor(res.nextCursor);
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
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
    return () => {
      controller.abort();
      loadMoreAbortRef.current?.abort();
      loadMoreAbortRef.current = null;
    };
  }, [slug, query, tag, detailReloadTick]);

  const updateFilters = useCallback(
    (next: ParsedPublicSearch) => {
      const params: Record<string, string> = {};
      if (next.q) {
        params.q = next.q;
      }
      if (next.tag) {
        params.tag = next.tag;
      }
      setSearchParams(params);
    },
    [setSearchParams],
  );

  const handleLoadMore = useCallback(() => {
    if (!nextCursor || loadingMore) {
      return;
    }
    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;
    setLoadingMore(true);
    setLoadMoreError(null);
    apiClient.public
      .collectionDetail(
        slug,
        {
          q: query || undefined,
          tag: tag || undefined,
          cursor: nextCursor,
          limit: PAGE_LIMIT,
        },
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) {
          setItems((prev) => mergeUniqueMedia(prev, res.items));
          setNextCursor(res.nextCursor);
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setLoadMoreError(formatApiErrorMessage(err, '加载更多合集图片失败，请重试'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingMore(false);
        }
      });
  }, [slug, nextCursor, loadingMore, query, tag]);

  const handleRetryDetail = useCallback(() => {
    setDetailReloadTick((prev) => prev + 1);
    if (collectionsError) {
      setCollectionsReloadTick((prev) => prev + 1);
    }
  }, [collectionsError]);

  if (notFound) {
    return <NotFoundPage />;
  }

  return (
    <div
      data-testid="public-collection-page"
      className="min-h-screen w-full bg-[#FFFFFF] text-[#181818]"
    >
      <PublicTopBar
        collections={collections}
        activeSlug={slug}
        searchQuery={query}
        searchTag={tag}
        onSearchSubmit={updateFilters}
      />

      <main className="mx-auto max-w-[1920px] px-4 py-6 md:px-6 md:py-8 xl:px-8">
        {collection && !detailError && (
          <div data-testid="collection-heading" className="mb-6 flex items-baseline gap-2">
            <h1 className="text-[18px] font-semibold tracking-[-0.015em] text-[#181818]">
              {collection.name}
            </h1>
            <span className="tabular-nums text-[14px] text-[#6A6A6A]">
              {collection.publicMediaCount}
            </span>
          </div>
        )}

        <PublicGalleryContent
          items={items}
          loading={loading}
          loadingMore={loadingMore}
          hasMore={nextCursor !== null}
          loadError={detailError}
          loadMoreError={loadMoreError}
          bannerError={collectionsError ?? actionError}
          onRetryMain={handleRetryDetail}
          onLoadMore={handleLoadMore}
          onRetryBanner={
            collectionsError ? () => setCollectionsReloadTick((prev) => prev + 1) : undefined
          }
          onDismissBanner={actionError ? () => setActionError(null) : undefined}
          onTileActionError={setActionError}
          activeQuery={query}
          activeTag={tag}
          onClearTag={() => updateFilters({ q: query || undefined })}
          emptyMessage="合集暂无图片"
          emptySearchMessage="未找到匹配图片"
          ariaLabel={collection?.name ?? '公开合集'}
          testId="collection-masonry"
        />
      </main>
    </div>
  );
}
