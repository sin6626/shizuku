import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';

import { ErrorState } from '../components/ErrorState';
import { PublicMasonryTile } from '../components/PublicMasonryTile';
import { PublicTopBar } from '../components/PublicTopBar';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { NotFoundPage } from './NotFoundPage';

export function PublicCollectionPage() {
  const { slug = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const [collections, setCollections] = useState<PublicCollectionDTO[]>([]);
  const [collectionsError, setCollectionsError] = useState<string | null>(null);
  const [collection, setCollection] = useState<PublicCollectionDTO | null>(null);
  const [items, setItems] = useState<PublicMediaDTO[]>([]);
  const [notFound, setNotFound] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [collectionsReloadTick, setCollectionsReloadTick] = useState(0);
  const [detailReloadTick, setDetailReloadTick] = useState(0);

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
    const controller = new AbortController();
    setLoading(true);
    setNotFound(false);
    setDetailError(null);
    apiClient.public
      .collectionDetail(slug, query ? { q: query } : undefined, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setCollection(res.collection);
          setItems(res.items);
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
    return () => controller.abort();
  }, [slug, query, detailReloadTick]);

  if (notFound) {
    return <NotFoundPage />;
  }

  const handleSearchSubmit = (nextQuery: string) => {
    if (nextQuery.length === 0) {
      setSearchParams({});
    } else {
      setSearchParams({ q: nextQuery });
    }
  };

  const handleRetryDetail = () => {
    setDetailReloadTick((prev) => prev + 1);
    if (collectionsError) {
      setCollectionsReloadTick((prev) => prev + 1);
    }
  };

  return (
    <div
      data-testid="public-collection-page"
      className="min-h-screen w-full bg-[#FFFFFF] text-[#181818]"
    >
      <PublicTopBar
        collections={collections}
        activeSlug={slug}
        searchQuery={query}
        onSearchSubmit={handleSearchSubmit}
      />

      <main className="mx-auto max-w-[1920px] px-4 py-6 md:px-6 md:py-8 xl:px-8">
        {!detailError && collectionsError && (
          <ErrorState
            compact
            message={collectionsError}
            onRetry={() => setCollectionsReloadTick((prev) => prev + 1)}
          />
        )}

        {collection && !detailError && (
          <div className="mb-6 flex items-baseline justify-between gap-4">
            <h1 className="text-[18px] font-semibold tracking-[-0.015em] text-[#181818]">
              {collection.name}
            </h1>
            <span className="tabular-nums text-[14px] text-[#6A6A6A]">
              {collection.publicMediaCount}
            </span>
          </div>
        )}

        {detailError ? (
          <ErrorState message={detailError} onRetry={handleRetryDetail} />
        ) : items.length > 0 ? (
          <section aria-label={collection?.name ?? '公开合集'} className="shizuku-masonry">
            {items.map((item) => (
              <PublicMasonryTile key={item.id} item={item} />
            ))}
          </section>
        ) : !loading ? (
          <div className="flex min-h-[42vh] items-center justify-center text-[14px] text-[#6A6A6A]">
            {query ? '未找到匹配图片' : '合集暂无图片'}
          </div>
        ) : null}
      </main>
    </div>
  );
}
