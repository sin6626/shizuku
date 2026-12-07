import type { AdminCollectionDTO, AdminMediaDTO, PublicMediaDTO } from '@shizuku/shared';
import { Check, Link2, Pencil, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';

import { BatchSelectionBar } from '../components/BatchSelectionBar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CreateCollectionModal } from '../components/CreateCollectionModal';
import { EditCollectionModal } from '../components/EditCollectionModal';
import { ErrorState } from '../components/ErrorState';
import { Icon } from '../components/Icon';
import { Drop } from '../components/Drop';
import { LibraryGrid } from '../components/LibraryGrid';
import { AddPicturesNotice } from '../components/LibraryNotice';
import { LibraryShell, ROW_HEIGHT_RANGE } from '../components/LibraryShell';
import { LoadMore } from '../components/LoadMore';
import { UploadTray } from '../components/UploadTray';
import { DropZone } from '../components/ui/dropzone';
import { Switch } from '../components/ui/switch';
import { Tip } from '../components/ui/tooltip';
import { computeShiftSelectionRange } from '../lib/admin-helpers';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { copyTextToClipboard } from '../lib/clipboard';
import { FEED_PAGE_SIZE } from '../lib/gallery-layout';
import { subscribeLibraryMutated } from '../lib/library-events';
import type { LightboxRouteState, RectBox } from '../lib/lightbox-math';
import { useMorePages } from '../lib/use-more-pages';
import { useUploads } from '../lib/use-uploads';
import { useStoredNumber } from '../lib/view-mode';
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
  const [answeredSlug, setAnsweredSlug] = useState<string | null>(null);
  const [collectionsReloadTick, setCollectionsReloadTick] = useState(0);
  const [mediaReloadTick, setMediaReloadTick] = useState(0);

  const [createColOpen, setCreateColOpen] = useState(false);
  const [editColOpen, setEditColOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [visibilityBusy, setVisibilityBusy] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectionAnchorRef = useRef<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const orderedIds = useMemo(() => items.map((item) => item.id), [items]);
  const current = collections.find((c) => c.slug === slug) ?? null;

  const [rowHeight, setRowHeight] = useStoredNumber(
    'shizuku:row-height',
    ROW_HEIGHT_RANGE.fallback,
    ROW_HEIGHT_RANGE.min,
    ROW_HEIGHT_RANGE.max,
  );
  const reload = useCallback(() => {
    setMediaReloadTick((prev) => prev + 1);
    setCollectionsReloadTick((prev) => prev + 1);
  }, []);
  const uploads = useUploads({
    enabled: gate.status === 'authenticated' && current !== null,
    collectionId: current?.id,
    onSucceeded: reload,
  });

  useEffect(() => {
    setSelectedIds([]);
    selectionAnchorRef.current = null;
  }, [slug]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    return subscribeLibraryMutated(reload);
  }, [reload]);

  useEffect(() => {
    if (selectedIds.length === 0 || createColOpen || editColOpen || deleteConfirmOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        setSelectedIds([]);
        selectionAnchorRef.current = null;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [createColOpen, deleteConfirmOpen, editColOpen, selectedIds.length]);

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

  const fetchPage = useCallback(
    (cursor: string | undefined, signal: AbortSignal) =>
      apiClient.library.media(
        { collection: slug, trash: 'exclude', cursor, limit: FEED_PAGE_SIZE },
        signal,
      ),
    [slug],
  );
  const { startAfter, ...more } = useMorePages(items, setItems, fetchPage);

  useEffect(() => {
    if (gate.status !== 'authenticated') {
      return;
    }
    const controller = new AbortController();
    setMediaError(null);
    fetchPage(undefined, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setItems(res.items);
          setAnsweredSlug(slug);
          startAfter(res.nextCursor);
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
      });

    return () => controller.abort();
  }, [gate.status, slug, fetchPage, navigate, startAfter, mediaReloadTick]);

  const handleOpenLightbox = useCallback(
    (selectedItem: AdminMediaDTO, originRect: RectBox | null) => {
      const initialIndex = items.findIndex((entry) => entry.id === selectedItem.id);
      const state: LightboxRouteState = {
        backgroundLocation: location,
        items: items.map(projectToLightboxMedia),
        initialIndex: initialIndex >= 0 ? initialIndex : 0,
        originRect: originRect ?? undefined,
        triggerMediaId: selectedItem.id,
        isAdminContext: true,
      };
      navigate(`/m/${encodeURIComponent(selectedItem.id)}`, { state });
    },
    [items, location, navigate],
  );

  const handleToggleSelect = useCallback(
    (targetItem: AdminMediaDTO, shiftKey: boolean) => {
      if (shiftKey && selectionAnchorRef.current) {
        const range = computeShiftSelectionRange(orderedIds, selectionAnchorRef.current, targetItem.id);
        setSelectedIds((prev) => Array.from(new Set([...prev, ...range])));
        selectionAnchorRef.current = targetItem.id;
        return;
      }
      setSelectedIds((prev) =>
        prev.includes(targetItem.id)
          ? prev.filter((id) => id !== targetItem.id)
          : [...prev, targetItem.id],
      );
      selectionAnchorRef.current = targetItem.id;
    },
    [orderedIds],
  );

  const handleToggleVisibility = async () => {
    if (!current || visibilityBusy) {
      return;
    }
    setVisibilityBusy(true);
    setActionError(null);
    const nextVisibility = current.visibility === 'public' ? 'private' : 'public';
    try {
      const res = await apiClient.library.updateCollection(current.id, {
        visibility: nextVisibility,
      });
      setCollections((prev) =>
        prev.map((item) => (item.id === res.collection.id ? res.collection : item)),
      );
    } catch (err: unknown) {
      setActionError(formatApiErrorMessage(err, '切换合集公开状态失败，请重试'));
    } finally {
      setVisibilityBusy(false);
    }
  };

  const handleCopyPublicLink = async () => {
    if (!current || current.visibility !== 'public') {
      return;
    }
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const shareUrl = `${origin}/c/${encodeURIComponent(current.slug)}`;
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    try {
      await copyTextToClipboard(shareUrl);
      setCopiedLink(true);
      copyTimerRef.current = window.setTimeout(() => setCopiedLink(false), 1800);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : '复制合集公开链接失败，请手动复制');
    }
  };

  const handleConfirmDeleteCollection = async () => {
    if (!current || deleteBusy) {
      return;
    }
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await apiClient.library.deleteCollection(current.id);
      setDeleteConfirmOpen(false);
      void navigate('/library', { replace: true });
    } catch (err: unknown) {
      setDeleteError(formatApiErrorMessage(err, '删除合集失败，请重试'));
    } finally {
      setDeleteBusy(false);
    }
  };

  if (gate.status === 'checking') {
    return <div className="min-h-screen" />;
  }

  if (gate.status === 'error') {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <ErrorState
          message={gate.errorMessage ?? '无法校验登录状态，请稍后重试'}
          onRetry={gate.retry}
        />
      </div>
    );
  }

  const handleRetryMedia = () => {
    setMediaReloadTick((prev) => prev + 1);
    if (collectionsError) {
      setCollectionsReloadTick((prev) => prev + 1);
    }
  };

  const isPublic = current?.visibility === 'public';
  const selectIds = (ids: string[]) => {
    setSelectedIds(ids);
    selectionAnchorRef.current = null;
  };

  return (
    <div data-testid="library-collection-page" {...uploads.dropZone}>
      <LibraryShell
        collections={collections}
        activeNav="collection"
        activeCollectionSlug={slug}
        onOpenCreateCollection={() => setCreateColOpen(true)}
        toolbar={{ rowHeight, onRowHeightChange: setRowHeight, onFilesChosen: uploads.add }}
      >
        {current && (
          <div data-testid="collection-manage-bar" className="sz-collection-head">
            <div>
              <h1>{current.name}</h1>
              <p className="sz-collection-meta">
                <span className="tabular-nums">{current.mediaCount} 张</span>
                {current.description && <span>{current.description}</span>}
              </p>
            </div>
            <label className="sz-public-toggle" data-public={isPublic}>
              <Drop size={10} />
              <span>{isPublic ? '已公开' : '只有自己'}</span>
              <Switch
                checked={isPublic}
                onCheckedChange={() => void handleToggleVisibility()}
                disabled={visibilityBusy}
                label="公开合集"
                testId="collection-visibility-toggle"
              />
            </label>
            {isPublic && (
              <button
                type="button"
                onClick={() => void handleCopyPublicLink()}
                data-testid="collection-copy-public-link"
                className="sz-btn"
              >
                <Icon icon={copiedLink ? Check : Link2} />
                {copiedLink ? '已复制' : '链接'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setEditColOpen(true)}
              data-testid="collection-edit-btn"
              className="sz-btn"
            >
              <Icon icon={Pencil} />
              编辑
            </button>
            <Tip label="删除合集">
              <button
                type="button"
                onClick={() => {
                  setDeleteError(null);
                  setDeleteConfirmOpen(true);
                }}
                data-testid="collection-delete-btn"
                aria-label="删除合集"
                className="sz-icon-btn sz-icon-danger"
              >
                <Icon icon={Trash2} />
              </button>
            </Tip>
          </div>
        )}

        {!mediaError && (collectionsError || actionError) && (
          <ErrorState
            compact
            message={(collectionsError ?? actionError)!}
            actionVariant={collectionsError ? 'retry' : 'dismiss'}
            onRetry={
              collectionsError
                ? () => setCollectionsReloadTick((prev) => prev + 1)
                : () => setActionError(null)
            }
          />
        )}

        <UploadTray uploads={uploads} onSelect={selectIds} />

        {mediaError ? (
          <ErrorState message={mediaError} onRetry={handleRetryMedia} />
        ) : items.length > 0 ? (
          <>
            <LibraryGrid
              items={items}
              collections={collections}
              arrangement="flat"
              rowHeight={rowHeight}
              selectedIds={selectedSet}
              ariaLabel={current?.name ?? '合集图片'}
              testId="library-collection-masonry"
              onOpenLightbox={handleOpenLightbox}
              onActionError={setActionError}
              onToggleSelect={handleToggleSelect}
            />
            <LoadMore pages={more} />
          </>
        ) : answeredSlug === slug && uploads.entries.length === 0 ? (
          <AddPicturesNotice title="这个合集还没有图" onFiles={uploads.add} />
        ) : null}
      </LibraryShell>

      <BatchSelectionBar
        selectedIds={selectedIds}
        previewItems={items}
        collections={collections}
        currentCollectionId={current?.id}
        onClearSelection={() => selectIds([])}
        onBatchCompleted={() => {
          selectIds([]);
          reload();
        }}
        onError={setActionError}
      />

      <DropZone active={uploads.dragActive} target={`「${current?.name ?? slug}」`} />

      <CreateCollectionModal
        open={createColOpen}
        onClose={() => setCreateColOpen(false)}
        onCreated={() => setCollectionsReloadTick((prev) => prev + 1)}
      />

      <EditCollectionModal
        open={editColOpen}
        collection={current}
        onClose={() => setEditColOpen(false)}
        onUpdated={(updated) => {
          setCollections((prev) =>
            prev.map((item) => (item.id === updated.id ? updated : item)),
          );
          if (updated.slug !== slug) {
            void navigate(`/library/collections/${encodeURIComponent(updated.slug)}`, {
              replace: true,
            });
          }
        }}
      />

      <ConfirmDialog
        open={deleteConfirmOpen}
        title={`删除合集「${current?.name ?? ''}」？`}
        description="只删除合集，里面的图还留在图库里。"
        confirmLabel="删除合集"
        tone="danger"
        busy={deleteBusy}
        errorMessage={deleteError}
        onConfirm={() => void handleConfirmDeleteCollection()}
        onCancel={() => setDeleteConfirmOpen(false)}
      />
    </div>
  );
}
