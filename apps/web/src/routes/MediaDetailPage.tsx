import type { AdminMediaDTO, AdminMediaDetailResponse, PublicMediaDTO } from '@shizuku/shared';
import { ArrowLeft } from 'kubai-icons-react/line';
import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';

import { ErrorState } from '../components/ErrorState';
import { Icon } from '../components/Icon';
import { MediaLightbox } from '../components/MediaLightbox';
import { newerRecord, viewerAfterTrash } from '../lib/admin-helpers';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { dispatchLibraryMutated } from '../lib/library-events';
import { useLightboxFeed } from '../lib/lightbox-context';
import type { LightboxRouteState } from '../lib/lightbox-math';
import { notify } from '../components/ui/toaster';
import { NotFoundPage } from './NotFoundPage';

/**
 * Puts a picture in the trash from the library viewer, with six seconds to take it back, as the batch bar does. The
 * viewer has already moved on (or closed) when this runs.
 */
function trashFromViewer(media: PublicMediaDTO): void {
  void apiClient.library.batchMedia({ ids: [media.id], action: 'trash' }).then(
    () => {
      dispatchLibraryMutated();
      notify({
        id: 'viewer-trash',
        message: '已移入回收站',
        thumbUrl: media.thumbUrl,
        duration: 6000,
        action: {
          label: '撤销',
          onClick: () =>
            void apiClient.library.batchMedia({ ids: [media.id], action: 'restore' }).then(
              () => dispatchLibraryMutated(),
              (err: unknown) =>
                notify({ kind: 'error', message: formatApiErrorMessage(err, '没能撤销，图还在回收站里') }),
            ),
        },
      });
    },
    (err: unknown) => notify({ kind: 'error', message: formatApiErrorMessage(err, '没能移到回收站，请重试') }),
  );
}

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

/**
 * Cold-entry `/m/:id` standalone route (supports both public visitors and authenticated admin).
 */
export function MediaDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [media, setMedia] = useState<PublicMediaDTO | null>(null);
  const [owned, setOwned] = useState<AdminMediaDTO | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setNotFound(false);
    setLoadError(null);
    setOwned(null);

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
          const detail = await apiClient.library.mediaDetail(id, controller.signal);
          if (!controller.signal.aborted) {
            setOwned(detail.media);
            setMedia(projectAdminMediaForLightbox(detail.media));
          }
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

  const handleOwnerUpdated = useCallback((detail: AdminMediaDetailResponse) => {
    setOwned((had) => newerRecord(had, detail.media));
    setMedia(projectAdminMediaForLightbox(detail.media));
    dispatchLibraryMutated();
  }, []);

  if (notFound) {
    return <NotFoundPage />;
  }

  if (loadError) {
    return (
      <div
        data-testid="media-detail-page"
        className="relative flex min-h-screen w-full items-center justify-center px-6"
      >
        <Link to="/" aria-label="返回" className="sz-icon-btn !absolute top-[10px] left-3">
          <Icon icon={ArrowLeft} />
        </Link>
        <ErrorState message={loadError} onRetry={() => setReloadTick((prev) => prev + 1)} />
      </div>
    );
  }

  if (!media) {
    return <div data-testid="media-detail-page" className="min-h-screen w-full" />;
  }

  return (
    <MediaLightbox
      mode="page"
      variant={owned ? 'library' : 'public'}
      media={media}
      backTo={owned ? '/library' : '/'}
      copyUrl={owned?.originalUrl ?? undefined}
      owner={owned ? { media: owned, onUpdated: handleOwnerUpdated } : undefined}
      onTrash={(picture) => {
        trashFromViewer(picture);
        navigate('/library', { replace: true });
      }}
    />
  );
}

export type ModalLightboxFetchKind = 'none' | 'public' | 'admin';

export function resolveModalLightboxFetchKind(
  isAdminContext: boolean,
  hasItemFromList: boolean,
): ModalLightboxFetchKind {
  if (isAdminContext) {
    return 'admin';
  }
  return hasItemFromList ? 'none' : 'public';
}

export interface ModalLightboxFetchCallbacks {
  readonly onPublicMedia: (media: PublicMediaDTO) => void;
  readonly onAdminMedia: (media: AdminMediaDTO) => void;
  readonly onNotFound: () => void;
  readonly onError: (message: string) => void;
}

/**
 * Loads lightbox metadata for the modal route:
 * - `'none'`: public modal already has the full `PublicMediaDTO` from the wall/collection feed (0 requests).
 * - `'public'`: public modal fallback when the ID is missing from the feed (1 public request, never probes auth/admin).
 * - `'admin'`: library modal fetches the owner's full record (with `originalUrl`).
 */
export function runModalLightboxFetch(
  kind: ModalLightboxFetchKind,
  id: string,
  callbacks: ModalLightboxFetchCallbacks,
): () => void {
  if (kind === 'none') {
    return () => {};
  }

  const controller = new AbortController();

  const run = async () => {
    if (kind === 'admin') {
      try {
        const { media } = await apiClient.library.mediaDetail(id, controller.signal);
        if (!controller.signal.aborted) {
          callbacks.onAdminMedia(media);
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 404) {
          callbacks.onNotFound();
          return;
        }
        callbacks.onError(formatApiErrorMessage(err, '备注加载失败，请重试'));
      }
      return;
    }

    try {
      const res = await apiClient.public.mediaDetail(id, controller.signal);
      if (!controller.signal.aborted) {
        callbacks.onPublicMedia(res.media);
      }
    } catch (err: unknown) {
      if (controller.signal.aborted) {
        return;
      }
      if (err instanceof ApiClientError && err.status === 404) {
        callbacks.onNotFound();
        return;
      }
      callbacks.onError(formatApiErrorMessage(err, '图片信息加载失败，请重试'));
    }
  };

  void run();
  return () => controller.abort();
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

  // The page behind keeps its feed live, so the viewer can turn past the pictures it had when it opened.
  const offered = useLightboxFeed();
  const feed = offered?.items.some((entry) => entry.id === id) ? offered : null;
  const items = feed?.items ?? routeState?.items ?? [];
  const total = feed?.total ?? routeState?.total;
  const activeIndex = items.findIndex((entry) => entry.id === id);
  useEffect(() => {
    if (feed?.hasMore && !feed.error && activeIndex >= feed.items.length - 3) {
      feed.load();
    }
  }, [activeIndex, feed]);
  const itemFromList = activeIndex >= 0 ? items[activeIndex] ?? null : null;

  const [fetchedMedia, setFetchedMedia] = useState<PublicMediaDTO | null>(null);
  const [ownedById, setOwnedById] = useState<Readonly<Record<string, AdminMediaDTO>>>({});
  const [metaError, setMetaError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const owned = isAdminContext ? (ownedById[id] ?? null) : null;
  // The library's list already holds the owner's record, all but the original's address: the sheet starts from it
  const listed = isAdminContext ? (routeState?.owned?.find((entry) => entry.id === id) ?? null) : null;
  const activeMedia = isAdminContext
    ? (owned ? projectAdminMediaForLightbox(owned) : itemFromList)
    : (itemFromList ?? (fetchedMedia?.id === id ? fetchedMedia : null));

  const fetchKind = resolveModalLightboxFetchKind(isAdminContext, itemFromList !== null);

  useEffect(() => {
    setMetaError(null);
    setNotFound(false);

    return runModalLightboxFetch(fetchKind, id, {
      onPublicMedia: setFetchedMedia,
      onAdminMedia: (media) =>
        setOwnedById((prev) => ({ ...prev, [media.id]: newerRecord(prev[media.id], media) })),
      onNotFound: () => setNotFound(true),
      onError: setMetaError,
    });
  }, [fetchKind, id, reloadTick]);

  const handleSelectIndex = useCallback(
    (nextIndex: number) => {
      const target = items[nextIndex];
      if (!target) {
        return;
      }
      const nextState: LightboxRouteState = {
        backgroundLocation: routeState?.backgroundLocation,
        items,
        total: total ?? items.length,
        owned: routeState?.owned,
        initialIndex: nextIndex,
        triggerMediaId: target.id,
        isAdminContext,
      };
      navigate(`/m/${encodeURIComponent(target.id)}`, {
        replace: true,
        state: nextState,
      });
    },
    [isAdminContext, items, navigate, routeState?.backgroundLocation, routeState?.owned, total],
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

  const handleOwnerUpdated = useCallback(({ media }: AdminMediaDetailResponse) => {
    setOwnedById((prev) => ({ ...prev, [media.id]: newerRecord(prev[media.id], media) }));
    dispatchLibraryMutated();
  }, []);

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
          className="fixed inset-0 z-50 flex items-center justify-center bg-surface px-6"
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
      variant={isAdminContext ? 'library' : 'public'}
      media={activeMedia}
      items={items}
      total={total}
      activeIndex={activeIndex}
      originRect={routeState?.originRect ?? null}
      onSelectIndex={items.length > 1 ? handleSelectIndex : undefined}
      onClose={handleClose}
      metaError={metaError}
      onRetryMeta={() => setReloadTick((prev) => prev + 1)}
      copyUrl={isAdminContext ? (owned?.originalUrl ?? undefined) : undefined}
      owner={isAdminContext ? { media: owned ?? listed, onUpdated: handleOwnerUpdated } : undefined}
      onTrash={(picture) => {
        // Move on first, with the picture out of the list: the next one takes its place, else the one before; with
        // none left, back to the library. Taken back from the trash, it is in the library again, not in this viewer.
        const after = routeState ? viewerAfterTrash(routeState, picture.id) : null;
        if (after?.triggerMediaId) {
          navigate(`/m/${encodeURIComponent(after.triggerMediaId)}`, { replace: true, state: after });
        } else {
          handleClose();
        }
        trashFromViewer(picture);
      }}
    />
  );
}
