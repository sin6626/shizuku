import type { AdminCollectionDTO, AdminMediaDTO } from '@shizuku/shared';
import { MoreHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';

import { ErrorState } from '../components/ErrorState';
import { Icon } from '../components/Icon';
import { LibraryShell, type LibraryVisibilityFilter } from '../components/LibraryShell';
import { MasonryGrid } from '../components/MasonryGrid';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { decodeThumbHashDataUrl } from '../lib/thumbhash';
import { useAdminGate } from './useAdminGate';

export function LibraryPage() {
  const gate = useAdminGate();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const view = searchParams.get('view') ?? 'all';
  const [visibilityFilter, setVisibilityFilter] = useState<LibraryVisibilityFilter>('all');
  const [collections, setCollections] = useState<AdminCollectionDTO[]>([]);
  const [collectionsError, setCollectionsError] = useState<string | null>(null);
  const [items, setItems] = useState<AdminMediaDTO[]>([]);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [collectionsReloadTick, setCollectionsReloadTick] = useState(0);
  const [mediaReloadTick, setMediaReloadTick] = useState(0);

  useEffect(() => {
    if (gate.status !== 'authenticated') {
      return;
    }
    const controller = new AbortController();
    setCollectionsError(null);
    apiClient.library
      .collections(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setCollections(res.items);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 401) {
          void navigate('/login', { replace: true });
          return;
        }
        setCollectionsError(formatApiErrorMessage(err, '合集清单加载失败，请重试'));
      });
    return () => controller.abort();
  }, [gate.status, navigate, collectionsReloadTick]);

  useEffect(() => {
    if (gate.status !== 'authenticated') {
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setMediaError(null);

    const resolvedVisibility =
      view === 'public'
        ? 'public'
        : visibilityFilter === 'all'
          ? undefined
          : visibilityFilter;

    apiClient.library
      .media(
        {
          unorganized: view === 'unorganized' ? true : undefined,
          visibility: resolvedVisibility,
          trash: view === 'trash' ? 'only' : 'exclude',
        },
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) {
          setItems(res.items);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 401) {
          void navigate('/login', { replace: true });
          return;
        }
        setMediaError(formatApiErrorMessage(err, '图库列表加载失败，请稍后重试'));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [gate.status, view, visibilityFilter, navigate, mediaReloadTick]);

  if (gate.status === 'checking') {
    return <div className="min-h-screen w-full bg-[#FFFFFF]" />;
  }

  if (gate.status === 'error') {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-[#FFFFFF]">
        <ErrorState
          message={gate.errorMessage ?? '无法校验登录状态，请稍后重试'}
          onRetry={gate.retry}
        />
      </div>
    );
  }

  const activeNav =
    view === 'unorganized' || view === 'public' || view === 'trash' ? view : 'all';

  const handleRetryMedia = () => {
    setMediaReloadTick((prev) => prev + 1);
    if (collectionsError) {
      setCollectionsReloadTick((prev) => prev + 1);
    }
  };

  return (
    <div data-testid="library-page">
      <LibraryShell
        collections={collections}
        activeNav={activeNav}
        visibilityFilter={visibilityFilter}
        onVisibilityFilterChange={setVisibilityFilter}
      >
        {!mediaError && collectionsError && (
          <ErrorState
            compact
            message={collectionsError}
            onRetry={() => setCollectionsReloadTick((prev) => prev + 1)}
          />
        )}

        {mediaError ? (
          <ErrorState message={mediaError} onRetry={handleRetryMedia} />
        ) : items.length > 0 ? (
          <MasonryGrid
            items={items}
            maxColumns={4}
            ariaLabel="私人图库"
            testId="library-masonry"
            renderItem={(item) => {
              const placeholderUrl = decodeThumbHashDataUrl(item.thumbhash);
              return (
                <Link
                  to={`/m/${encodeURIComponent(item.id)}`}
                  className="group shizuku-tile-frame block w-full focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                  style={{
                    aspectRatio: `${item.width} / ${item.height}`,
                    backgroundColor: item.dominantColor ?? '#F5F5F7',
                    ...(placeholderUrl
                      ? {
                          backgroundImage: `url("${placeholderUrl}")`,
                          backgroundSize: 'cover',
                          backgroundPosition: 'center',
                        }
                      : {}),
                  }}
                >
                  <img
                    src={item.thumbUrl}
                    alt={item.title ?? ''}
                    width={item.width}
                    height={item.height}
                    loading="lazy"
                    decoding="async"
                    className="block h-full w-full object-contain"
                  />

                  {item.visibility === 'public' && (
                    <span className="pointer-events-none absolute top-3 left-3 z-[3] inline-flex items-center gap-2 rounded-full bg-[#FFFFFF] px-3 py-1 text-[12px] font-medium text-[#181818] shadow-[0_2px_8px_rgba(24,24,24,0.08)]">
                      <span className="h-2 w-2 rounded-full bg-[#1D4ED8]" />
                      <span>已公开</span>
                    </span>
                  )}

                  <span aria-hidden="true" className="shizuku-tile-action">
                    <Icon icon={MoreHorizontal} />
                  </span>
                </Link>
              );
            }}
          />
        ) : !loading ? (
          <div className="flex min-h-[48vh] items-center justify-center text-[14px] text-[#6A6A6A]">
            当前视图暂无图片
          </div>
        ) : null}
      </LibraryShell>
    </div>
  );
}
