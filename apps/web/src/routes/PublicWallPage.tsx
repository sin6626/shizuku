import type { PublicCollectionDTO, PublicMediaDTO } from '@shizuku/shared';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';

import { ErrorState } from '../components/ErrorState';
import { PublicMasonryTile } from '../components/PublicMasonryTile';
import { PublicTopBar } from '../components/PublicTopBar';
import { apiClient, formatApiErrorMessage } from '../lib/api';

export function PublicWallPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const [collections, setCollections] = useState<PublicCollectionDTO[]>([]);
  const [collectionsError, setCollectionsError] = useState<string | null>(null);
  const [items, setItems] = useState<PublicMediaDTO[]>([]);
  const [wallError, setWallError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [collectionsReloadTick, setCollectionsReloadTick] = useState(0);
  const [wallReloadTick, setWallReloadTick] = useState(0);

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
    const controller = new AbortController();
    setLoading(true);
    setWallError(null);
    apiClient.public
      .wall(query ? { q: query } : undefined, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setItems(res.items);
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
    return () => controller.abort();
  }, [query, wallReloadTick]);

  const handleSearchSubmit = (nextQuery: string) => {
    if (nextQuery.length === 0) {
      setSearchParams({});
    } else {
      setSearchParams({ q: nextQuery });
    }
  };

  const handleRetryWall = () => {
    setWallReloadTick((prev) => prev + 1);
    if (collectionsError) {
      setCollectionsReloadTick((prev) => prev + 1);
    }
  };

  return (
    <div data-testid="public-wall-page" className="min-h-screen w-full bg-[#FFFFFF] text-[#181818]">
      <PublicTopBar
        collections={collections}
        activeSlug={null}
        searchQuery={query}
        onSearchSubmit={handleSearchSubmit}
      />

      <main className="mx-auto max-w-[1920px] px-4 py-6 md:px-6 md:py-8 xl:px-8">
        {!wallError && collectionsError && (
          <ErrorState
            compact
            message={collectionsError}
            onRetry={() => setCollectionsReloadTick((prev) => prev + 1)}
          />
        )}

        {wallError ? (
          <ErrorState message={wallError} onRetry={handleRetryWall} />
        ) : items.length > 0 ? (
          <section aria-label="公开图墙" data-testid="public-masonry" className="shizuku-masonry">
            {items.map((item) => (
              <PublicMasonryTile key={item.id} item={item} />
            ))}
          </section>
        ) : !loading ? (
          <div className="flex min-h-[48vh] flex-col items-center justify-center text-center">
            <p className="text-[14px] text-[#6A6A6A]">
              {query ? '未找到匹配的公开图片' : '暂无公开图片'}
            </p>
          </div>
        ) : null}
      </main>
    </div>
  );
}
