import type { AdminCollectionDTO, AdminMediaDTO, PublicMediaDTO } from '@shizuku/shared';
import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';

import { CreateCollectionModal } from '../components/CreateCollectionModal';
import { ErrorState } from '../components/ErrorState';
import { LibraryMasonryTile } from '../components/LibraryMasonryTile';
import { LibraryShell } from '../components/LibraryShell';
import { LibraryUploadModal } from '../components/LibraryUploadModal';
import { MasonryGrid } from '../components/MasonryGrid';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import type { LightboxRouteState, RectBox } from '../lib/lightbox-math';
import { useAdminGate } from './useAdminGate';

function projectToLightboxMedia(item: AdminMediaDTO): PublicMediaDTO {
  return {
    id: item.id,
    mediaType: item.mediaType,
    mimeType: item.mimeType,
    sizeBytes: item.sizeBytes,
    width: item.width,
    height: item.height,
    durationMs: item.durationMs,
    thumbUrl: item.thumbUrl,
    displayUrl: item.displayUrl,
    thumbhash: item.thumbhash,
    dominantColor: item.dominantColor,
    title: item.title,
    sourceUrl: item.sourceUrl,
    tags: item.tags,
    createdAt: item.createdAt,
  };
}

export function LibraryCollectionPage() {
  const gate = useAdminGate();
  const location = useLocation();
  const navigate = useNavigate();
  const { slug = '' } = useParams();
  const [collections, setCollections] = useState<AdminCollectionDTO[]>([]);
  const [collectionsError, setCollectionsError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [items, setItems] = useState<AdminMediaDTO[]>([]);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [collectionsReloadTick, setCollectionsReloadTick] = useState(0);
  const [mediaReloadTick, setMediaReloadTick] = useState(0);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [createColOpen, setCreateColOpen] = useState(false);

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

  const handleOpenLightbox = useCallback(
    (selectedItem: AdminMediaDTO, originRect: RectBox) => {
      const initialIndex = items.findIndex((entry) => entry.id === selectedItem.id);
      const state: LightboxRouteState = {
        backgroundLocation: location,
        items: items.map(projectToLightboxMedia),
        initialIndex: initialIndex >= 0 ? initialIndex : 0,
        originRect,
        triggerMediaId: selectedItem.id,
        isAdminContext: true,
      };
      navigate(`/m/${encodeURIComponent(selectedItem.id)}`, { state });
    },
    [items, location, navigate],
  );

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
        onOpenUpload={() => setUploadOpen(true)}
        onOpenCreateCollection={() => setCreateColOpen(true)}
      >
        {!mediaError && (collectionsError || actionError) && (
          <ErrorState
            compact
            message={(collectionsError ?? actionError)!}
            actionVariant={collectionsError ? 'retry' : 'dismiss'}
            actionLabel={collectionsError ? '重试' : '关闭'}
            onRetry={
              collectionsError
                ? () => setCollectionsReloadTick((prev) => prev + 1)
                : () => setActionError(null)
            }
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
            renderItem={(item) => (
              <LibraryMasonryTile
                item={item}
                onOpenLightbox={handleOpenLightbox}
                onActionError={setActionError}
              />
            )}
          />
        ) : !loading ? (
          <div className="flex min-h-[48vh] items-center justify-center text-[14px] text-[#6A6A6A]">
            该合集暂无图片
          </div>
        ) : null}
      </LibraryShell>

      <LibraryUploadModal
        open={uploadOpen}
        collections={collections}
        pendingFiles={[]}
        onConsumePendingFiles={() => undefined}
        onClose={() => setUploadOpen(false)}
        onUploadSucceeded={() => {
          setMediaReloadTick((prev) => prev + 1);
          setCollectionsReloadTick((prev) => prev + 1);
        }}
      />

      <CreateCollectionModal
        open={createColOpen}
        onClose={() => setCreateColOpen(false)}
        onCreated={() => setCollectionsReloadTick((prev) => prev + 1)}
      />
    </div>
  );
}
