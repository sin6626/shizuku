import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

import { PublicGalleryContent } from '../components/PublicGalleryContent';
import { PublicTopBar } from '../components/PublicTopBar';
import { apiClient, formatApiErrorMessage } from '../lib/api';
import type { ParsedPublicSearch } from '../lib/search';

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

export function PublicWallPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const tag = searchParams.get('tag') ?? '';

  const [collections, setCollections] = useState<PublicCollectionDTO[]>([]);
  const [collectionsError, setCollectionsError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [items, setItems] = useState<PublicMediaDTO[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [wallError, setWallError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [collectionsReloadTick, setCollectionsReloadTick] = useState(0);
  const [wallReloadTick, setWallReloadTick] = useState(0);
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
          setCollectionsError(formatApiErrorMessage(err, '合集列表加载失败，请重试'));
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
    setWallError(null);
    setLoadMoreError(null);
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
          setNextCursor(res.nextCursor);
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setWallError(formatApiErrorMessage(err, '公开图墙加载失败，请稍后重试'));
        }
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
  }, [query, tag, wallReloadTick]);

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
      .wall(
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
          setLoadMoreError(formatApiErrorMessage(err, '加载更多图片失败，请重试'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingMore(false);
        }
      });
  }, [nextCursor, loadingMore, query, tag]);

  const handleRetryWall = useCallback(() => {
    setWallReloadTick((prev) => prev + 1);
    if (collectionsError) {
      setCollectionsReloadTick((prev) => prev + 1);
    }
  }, [collectionsError]);

  return (
    <div data-testid="public-wall-page" className="min-h-screen w-full bg-[#FFFFFF] text-[#181818]">
      <PublicTopBar
        collections={collections}
        activeSlug={null}
        searchQuery={query}
        searchTag={tag}
        onSearchSubmit={updateFilters}
      />

      <main className="mx-auto max-w-[1920px] px-4 py-6 md:px-6 md:py-8 xl:px-8">
        <PublicGalleryContent
          items={items}
          loading={loading}
          loadingMore={loadingMore}
          hasMore={nextCursor !== null}
          loadError={wallError}
          loadMoreError={loadMoreError}
          bannerError={collectionsError ?? actionError}
          onRetryMain={handleRetryWall}
          onLoadMore={handleLoadMore}
          onRetryBanner={
            collectionsError ? () => setCollectionsReloadTick((prev) => prev + 1) : undefined
          }
          onDismissBanner={actionError ? () => setActionError(null) : undefined}
          onTileActionError={setActionError}
          activeQuery={query}
          activeTag={tag}
          onClearTag={() => updateFilters({ q: query || undefined })}
          emptyMessage="暂无公开图片"
          emptySearchMessage="未找到匹配的公开图片"
          ariaLabel="公开图墙"
          testId="public-masonry"
        />
      </main>
    </div>
  );
}
