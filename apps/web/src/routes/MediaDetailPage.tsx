import type {
  AdminCollectionDTO,
  AdminMediaDTO,
  AdminMediaDetailResponse,
  PublicCollectionDTO,
  PublicMediaDTO,
} from '@shizuku/shared';
import { ArrowLeft } from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';

import { ErrorState } from '../components/ErrorState';
import { Icon } from '../components/Icon';
import { MediaLightbox } from '../components/MediaLightbox';
import { isMediaEffectivelyPublic } from '../lib/admin-helpers';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { dispatchLibraryMutated } from '../lib/library-events';
import type { LightboxRouteState } from '../lib/lightbox-math';
import { NotFoundPage } from './NotFoundPage';

const LightboxAdminPanel = lazy(() =>
  import('../components/LightboxAdminPanel').then((mod) => ({
    default: mod.LightboxAdminPanel,
  })),
);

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
 * Cold-entry `/m/:id` standalone route (supports both public visitors and authenticated admin).
 */
export function MediaDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [media, setMedia] = useState<PublicMediaDTO | null>(null);
  const [collections, setCollections] = useState<PublicCollectionDTO[]>([]);
  const [adminDetail, setAdminDetail] = useState<AdminMediaDetailResponse | null>(null);
  const [allAdminCollections, setAllAdminCollections] = useState<AdminCollectionDTO[]>([]);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setNotFound(false);
    setLoadError(null);
    setAdminDetail(null);

    const run = async () => {
      let isAdmin = false;
      try {
        const auth = await apiClient.auth.me(controller.signal);
        isAdmin = auth.authenticated;
      } catch (authErr: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        // If auth check transiently fails, continue with public endpoint so visitors are unaffected
        void authErr;
      }

      if (controller.signal.aborted) {
        return;
      }

      if (isAdmin) {
        try {
          const [detailRes, colsRes] = await Promise.all([
            apiClient.library.mediaDetail(id, controller.signal),
            apiClient.library.collections(controller.signal),
          ]);
          if (controller.signal.aborted) {
            return;
          }
          setAdminDetail(detailRes);
          setAllAdminCollections(colsRes.items);
          setMedia(projectAdminMediaForLightbox(detailRes.media));
          setCollections(projectAdminCollectionsForLightbox(detailRes.collections));
          return;
        } catch (adminErr: unknown) {
          if (controller.signal.aborted) {
            return;
          }
          if (adminErr instanceof ApiClientError && adminErr.status === 404) {
            setNotFound(true);
            return;
          }
          setLoadError(formatApiErrorMessage(adminErr, '图片详情加载失败，请稍后重试'));
          return;
        }
      }

      try {
        const res = await apiClient.public.mediaDetail(id, controller.signal);
        if (!controller.signal.aborted) {
          setMedia(res.media);
          setCollections(res.collections);
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 404) {
          setNotFound(true);
          return;
        }
        setLoadError(formatApiErrorMessage(err, '图片详情加载失败，请稍后重试'));
      }
    };

    void run();
    return () => controller.abort();
  }, [id, reloadTick]);

  const handleAdminUpdated = useCallback((detail: AdminMediaDetailResponse) => {
    setAdminDetail(detail);
    setMedia(projectAdminMediaForLightbox(detail.media));
    setCollections(projectAdminCollectionsForLightbox(detail.collections));
    dispatchLibraryMutated();
  }, []);

  const handleAdminRemoved = useCallback(() => {
    dispatchLibraryMutated();
    void navigate('/library', { replace: true });
  }, [navigate]);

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

  const showPublicCopyLink = adminDetail
    ? isMediaEffectivelyPublic(adminDetail.media, adminDetail.collections)
    : true;

  return (
    <MediaLightbox
      mode="page"
      media={media}
      collections={collections}
      showPublicCopyLink={showPublicCopyLink}
      backTo={adminDetail ? '/library' : '/'}
      adminSlot={
        adminDetail ? (
          <Suspense fallback={null}>
            <LightboxAdminPanel
              media={adminDetail.media}
              mediaCollections={adminDetail.collections}
              allCollections={allAdminCollections}
              onMediaUpdated={handleAdminUpdated}
              onMediaRemoved={handleAdminRemoved}
            />
          </Suspense>
        ) : undefined
      }
    />
  );
}

/**
 * Continuity FLIP modal `/m/:id` overlay mounted above a live background gallery (`/` or `/c/:slug` or `/library`).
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
  const [adminDetailById, setAdminDetailById] = useState<
    Readonly<Record<string, AdminMediaDetailResponse>>
  >({});
  const [allAdminCollections, setAllAdminCollections] = useState<AdminCollectionDTO[]>([]);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const activeAdminDetail = adminDetailById[id] ?? null;
  const activeMedia = activeAdminDetail
    ? projectAdminMediaForLightbox(activeAdminDetail.media)
    : (itemFromList ?? (fetchedMedia?.id === id ? fetchedMedia : null));
  const activeCollections = collectionsById[id] ?? [];

  useEffect(() => {
    const controller = new AbortController();
    setMetaError(null);
    setNotFound(false);

    const loadAdminData = async () => {
      try {
        const [detailRes, colsRes] = await Promise.all([
          apiClient.library.mediaDetail(id, controller.signal),
          apiClient.library.collections(controller.signal),
        ]);
        if (controller.signal.aborted) {
          return;
        }
        setAllAdminCollections(colsRes.items);
        setAdminDetailById((prev) => ({ ...prev, [detailRes.media.id]: detailRes }));
        setFetchedMedia(projectAdminMediaForLightbox(detailRes.media));
        setCollectionsById((prev) => ({
          ...prev,
          [detailRes.media.id]: projectAdminCollectionsForLightbox(detailRes.collections),
        }));
      } catch (err: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 404) {
          setNotFound(true);
          return;
        }
        setMetaError(formatApiErrorMessage(err, '图片管理信息加载失败，请重试'));
      }
    };

    const loadPublicAndOptionalAdmin = async () => {
      try {
        const res = await apiClient.public.mediaDetail(id, controller.signal);
        if (controller.signal.aborted) {
          return;
        }
        setFetchedMedia(res.media);
        setCollectionsById((prev) => ({
          ...prev,
          [res.media.id]: res.collections,
        }));

        // Check if current browser also holds a valid admin session to surface admin controls
        try {
          const auth = await apiClient.auth.me(controller.signal);
          if (!controller.signal.aborted && auth.authenticated) {
            await loadAdminData();
          }
        } catch (authErr: unknown) {
          void authErr;
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 404) {
          setNotFound(true);
          return;
        }
        setMetaError(formatApiErrorMessage(err, '合集信息加载失败，请重试'));
      }
    };

    if (isAdminContext) {
      void loadAdminData();
    } else {
      void loadPublicAndOptionalAdmin();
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

  const handleAdminUpdated = useCallback((detail: AdminMediaDetailResponse) => {
    setAdminDetailById((prev) => ({ ...prev, [detail.media.id]: detail }));
    setFetchedMedia(projectAdminMediaForLightbox(detail.media));
    setCollectionsById((prev) => ({
      ...prev,
      [detail.media.id]: projectAdminCollectionsForLightbox(detail.collections),
    }));
    dispatchLibraryMutated();
  }, []);

  const handleAdminRemoved = useCallback(
    (removedId: string) => {
      dispatchLibraryMutated();
      const remaining = items.filter((entry) => entry.id !== removedId);
      if (remaining.length > 0 && activeIndex >= 0) {
        const nextIdx = Math.min(activeIndex, remaining.length - 1);
        const target = remaining[nextIdx];
        if (target) {
          const nextState: LightboxRouteState = {
            backgroundLocation: routeState?.backgroundLocation,
            items: remaining,
            initialIndex: nextIdx,
            triggerMediaId: target.id,
            isAdminContext,
          };
          navigate(`/m/${encodeURIComponent(target.id)}`, {
            replace: true,
            state: nextState,
          });
          return;
        }
      }
      handleClose();
    },
    [activeIndex, handleClose, isAdminContext, items, navigate, routeState?.backgroundLocation],
  );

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

  const showPublicCopyLink = activeAdminDetail
    ? isMediaEffectivelyPublic(activeAdminDetail.media, activeAdminDetail.collections)
    : !isAdminContext;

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
      showPublicCopyLink={showPublicCopyLink}
      adminSlot={
        activeAdminDetail ? (
          <Suspense fallback={null}>
            <LightboxAdminPanel
              media={activeAdminDetail.media}
              mediaCollections={activeAdminDetail.collections}
              allCollections={allAdminCollections}
              onMediaUpdated={handleAdminUpdated}
              onMediaRemoved={handleAdminRemoved}
            />
          </Suspense>
        ) : undefined
      }
    />
  );
}
