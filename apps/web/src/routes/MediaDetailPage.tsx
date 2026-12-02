import type {
  AdminCollectionDTO,
  AdminMediaDTO,
  PublicCollectionDTO,
  PublicMediaDTO,
} from '@shizuku/shared';
import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';

import { ErrorState } from '../components/ErrorState';
import { Icon } from '../components/Icon';
import { MediaLightbox } from '../components/MediaLightbox';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import type { LightboxRouteState } from '../lib/lightbox-math';
import { NotFoundPage } from './NotFoundPage';

function projectAdminMediaForLightbox(item: AdminMediaDTO): PublicMediaDTO {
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

function projectAdminCollectionsForLightbox(
  cols: readonly AdminCollectionDTO[],
): PublicCollectionDTO[] {
  return cols
    .filter((col) => col.visibility === 'public')
    .map((col) => ({
      id: col.id,
      slug: col.slug,
      name: col.name,
      description: col.description,
      coverThumbUrl: col.coverThumbUrl,
      publicMediaCount: col.mediaCount,
      sortOrder: col.sortOrder,
    }));
}

/**
 * Cold-entry `/m/:id` standalone public share route (no background wall mounted).
 */
export function MediaDetailPage() {
  const { id = '' } = useParams();
  const [media, setMedia] = useState<PublicMediaDTO | null>(null);
  const [collections, setCollections] = useState<PublicCollectionDTO[]>([]);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setNotFound(false);
    setLoadError(null);
    apiClient.public
      .mediaDetail(id, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setMedia(res.media);
          setCollections(res.collections);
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
        setLoadError(formatApiErrorMessage(err, '图片详情加载失败，请稍后重试'));
      });
    return () => controller.abort();
  }, [id, reloadTick]);

  if (notFound) {
    return <NotFoundPage />;
  }

  if (loadError) {
    return (
      <div
        data-testid="media-detail-page"
        className="relative flex min-h-screen w-full items-center justify-center bg-[#F5F5F7] px-6 text-[#181818]"
      >
        <Link
          to="/"
          className="absolute top-4 left-4 z-10 inline-flex h-10 items-center gap-2 rounded-full bg-[#FFFFFF] px-4 text-[14px] font-medium text-[#181818] ring-1 ring-[rgba(24,24,24,0.08)] shadow-[0_4px_16px_rgba(24,24,24,0.06)] hover:text-[#1D4ED8] lg:top-6 lg:left-6"
        >
          <Icon icon={ArrowLeft} />
          <span>返回</span>
        </Link>
        <ErrorState message={loadError} onRetry={() => setReloadTick((prev) => prev + 1)} />
      </div>
    );
  }

  if (!media) {
    return (
      <div
        data-testid="media-detail-page"
        className="flex min-h-screen w-full bg-[#F5F5F7] text-[#181818]"
      />
    );
  }

  return <MediaLightbox mode="page" media={media} collections={collections} />;
}

/**
 * Continuity FLIP modal `/m/:id` overlay mounted above a live background gallery (`/` or `/c/:slug`).
 */
export function MediaLightboxModalRoute() {
  const { id = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const routeState = (location.state as LightboxRouteState | null) ?? null;

  const isAdminContext = Boolean(routeState?.isAdminContext);

  const items = routeState?.items ?? [];
  const activeIndex = items.findIndex((entry) => entry.id === id);
  const itemFromList = activeIndex >= 0 ? items[activeIndex] ?? null : null;

  const [fetchedMedia, setFetchedMedia] = useState<PublicMediaDTO | null>(null);
  const [collectionsById, setCollectionsById] = useState<
    Readonly<Record<string, readonly PublicCollectionDTO[]>>
  >({});
  const [metaError, setMetaError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const activeMedia = itemFromList ?? (fetchedMedia?.id === id ? fetchedMedia : null);
  const activeCollections = collectionsById[id] ?? [];

  useEffect(() => {
    const controller = new AbortController();
    setMetaError(null);
    setNotFound(false);

    if (isAdminContext) {
      apiClient.library
        .mediaDetail(id, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setFetchedMedia(projectAdminMediaForLightbox(res.media));
            setCollectionsById((prev) => ({
              ...prev,
              [res.media.id]: projectAdminCollectionsForLightbox(res.collections),
            }));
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
          setMetaError(formatApiErrorMessage(err, '合集信息加载失败，请重试'));
        });
    } else {
      apiClient.public
        .mediaDetail(id, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setFetchedMedia(res.media);
            setCollectionsById((prev) => ({
              ...prev,
              [res.media.id]: res.collections,
            }));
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
          setMetaError(formatApiErrorMessage(err, '合集信息加载失败，请重试'));
        });
    }

    return () => controller.abort();
  }, [id, isAdminContext, reloadTick]);

  const handleSelectIndex = useCallback(
    (nextIndex: number) => {
      const target = items[nextIndex];
      if (!target) {
        return;
      }
      const nextState: LightboxRouteState = {
        backgroundLocation: routeState?.backgroundLocation,
        items,
        initialIndex: nextIndex,
        triggerMediaId: target.id,
        isAdminContext,
      };
      navigate(`/m/${encodeURIComponent(target.id)}`, {
        replace: true,
        state: nextState,
      });
    },
    [isAdminContext, items, navigate, routeState?.backgroundLocation],
  );

  const handleClose = useCallback(() => {
    if (window.history.length > 1) {
      navigate(-1);
      return;
    }
    const bg = routeState?.backgroundLocation;
    const fallbackUrl = bg ? `${bg.pathname}${bg.search}${bg.hash}` : '/';
    navigate(fallbackUrl, { replace: true });
  }, [navigate, routeState?.backgroundLocation]);

  if (notFound) {
    return <NotFoundPage />;
  }

  if (!activeMedia) {
    if (metaError) {
      return (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="media-lightbox"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#F5F5F7] px-6"
        >
          <ErrorState message={metaError} onRetry={() => setReloadTick((prev) => prev + 1)} />
        </div>
      );
    }
    return null;
  }

  return (
    <MediaLightbox
      mode="modal"
      media={activeMedia}
      collections={activeCollections}
      items={items}
      activeIndex={activeIndex}
      originRect={routeState?.originRect ?? null}
      onSelectIndex={items.length > 1 ? handleSelectIndex : undefined}
      onClose={handleClose}
      metaError={metaError}
      onRetryMeta={() => setReloadTick((prev) => prev + 1)}
    />
  );
}
