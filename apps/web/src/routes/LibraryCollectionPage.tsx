import type { AdminCollectionDTO, AdminMediaDTO } from '@shizuku/shared';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';

import { ErrorState } from '../components/ErrorState';
import { LibraryShell } from '../components/LibraryShell';
import { MasonryGrid } from '../components/MasonryGrid';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { decodeThumbHashDataUrl } from '../lib/thumbhash';
import { useAdminGate } from './useAdminGate';

export function LibraryCollectionPage() {
  const gate = useAdminGate();
  const navigate = useNavigate();
  const { slug = '' } = useParams();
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
    apiClient.library
      .media({ collection: slug, trash: 'exclude' }, controller.signal)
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
        setMediaError(formatApiErrorMessage(err, '合集图片加载失败，请稍后重试'));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [gate.status, slug, navigate, mediaReloadTick]);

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

  const current = collections.find((c) => c.slug === slug);

  const handleRetryMedia = () => {
    setMediaReloadTick((prev) => prev + 1);
    if (collectionsError) {
      setCollectionsReloadTick((prev) => prev + 1);
    }
  };

  return (
    <div data-testid="library-collection-page">
      <LibraryShell
        collections={collections}
        activeNav="collection"
        activeCollectionSlug={slug}
        headerTitle={current ? current.name : slug}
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
            ariaLabel={current?.name ?? '合集图片'}
            testId="library-collection-masonry"
            renderItem={(item) => {
              const placeholderUrl = decodeThumbHashDataUrl(item.thumbhash);
              return (
                <Link
                  to={`/m/${encodeURIComponent(item.id)}`}
                  className="shizuku-tile-frame block w-full"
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
                </Link>
              );
            }}
          />
        ) : !loading ? (
          <div className="flex min-h-[48vh] items-center justify-center text-[14px] text-[#6A6A6A]">
            该合集暂无图片
          </div>
        ) : null}
      </LibraryShell>
    </div>
  );
}
