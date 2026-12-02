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
import { LibraryMasonryTile } from '../components/LibraryMasonryTile';
import { LibraryShell } from '../components/LibraryShell';
import { LibraryUploadModal } from '../components/LibraryUploadModal';
import { MasonryGrid } from '../components/MasonryGrid';
import { computeShiftSelectionRange } from '../lib/admin-helpers';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { copyTextToClipboard } from '../lib/clipboard';
import { subscribeLibraryMutated } from '../lib/library-events';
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
    return subscribeLibraryMutated(() => {
      setMediaReloadTick((prev) => prev + 1);
      setCollectionsReloadTick((prev) => prev + 1);
    });
  }, []);

  useEffect(() => {
    if (selectedIds.length === 0 || uploadOpen || createColOpen || editColOpen || deleteConfirmOpen) {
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
  }, [createColOpen, deleteConfirmOpen, editColOpen, selectedIds.length, uploadOpen]);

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

  const handleRetryMedia = () => {
    setMediaReloadTick((prev) => prev + 1);
    if (collectionsError) {
      setCollectionsReloadTick((prev) => prev + 1);
    }
  };

  const selectionMode = selectedIds.length > 0;
  const isPublic = current?.visibility === 'public';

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
        {/* Collection management header bar */}
        {current && (
          <div
            data-testid="collection-manage-bar"
            className="mb-6 flex flex-col gap-4 border-b border-[rgba(24,24,24,0.08)] pb-6 md:flex-row md:items-center md:justify-between"
          >
            <div className="min-w-0 space-y-1">
              {current.description && (
                <p className="break-words text-[14px] text-[#181818]">{current.description}</p>
              )}
              <div className="flex flex-wrap items-center gap-2 tabular-nums text-[12px] text-[#6A6A6A]">
                <span>{current.mediaCount} 张图片</span>
                <span>·</span>
                <span>排序 {current.sortOrder}</span>
                <span>·</span>
                <span className="font-mono">/c/{current.slug}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[#F5F5F7] px-3">
                <span className="text-[14px] font-medium whitespace-nowrap text-[#181818]">
                  公开合集
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isPublic}
                  aria-label="公开合集"
                  disabled={visibilityBusy}
                  onClick={() => void handleToggleVisibility()}
                  data-testid="collection-visibility-toggle"
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 disabled:opacity-60 ${
                    isPublic ? 'bg-[#1D4ED8]' : 'bg-[rgba(24,24,24,0.18)]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-[#FFFFFF] shadow-[0_1px_2px_rgba(24,24,24,0.2)] transition-transform duration-150 ${
                      isPublic ? 'translate-x-[18px]' : 'translate-x-[2px]'
                    }`}
                  />
                </button>
              </div>

              {isPublic && (
                <button
                  type="button"
                  onClick={() => void handleCopyPublicLink()}
                  data-testid="collection-copy-public-link"
                  className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[rgba(29,78,216,0.08)] px-3 text-[14px] font-medium whitespace-nowrap text-[#1D4ED8] transition-colors hover:bg-[rgba(29,78,216,0.14)]"
                >
                  <Icon icon={copiedLink ? Check : Link2} />
                  <span>{copiedLink ? '已复制链接' : '复制公开链接'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setEditColOpen(true)}
                data-testid="collection-edit-btn"
                className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[#F5F5F7] px-3 text-[14px] font-medium whitespace-nowrap text-[#181818] hover:bg-[rgba(24,24,24,0.09)]"
              >
                <Icon icon={Pencil} />
                <span>编辑</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDeleteError(null);
                  setDeleteConfirmOpen(true);
                }}
                data-testid="collection-delete-btn"
                className="inline-flex h-9 items-center gap-2 rounded-[8px] px-3 text-[14px] font-medium whitespace-nowrap text-[#DC2626] hover:bg-[rgba(220,38,38,0.08)]"
              >
                <Icon icon={Trash2} />
                <span>删除</span>
              </button>
            </div>
          </div>
        )}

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
          <div className={selectionMode ? 'pb-24' : undefined}>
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
                  selected={selectedSet.has(item.id)}
                  selectionMode={selectionMode}
                  onToggleSelect={handleToggleSelect}
                />
              )}
            />
          </div>
        ) : !loading ? (
          <div className="flex min-h-[48vh] items-center justify-center text-[14px] text-[#6A6A6A]">
            该合集暂无图片
          </div>
        ) : null}
      </LibraryShell>

      <BatchSelectionBar
        selectedIds={selectedIds}
        collections={collections}
        currentCollectionId={current?.id}
        onClearSelection={() => {
          setSelectedIds([]);
          selectionAnchorRef.current = null;
        }}
        onBatchCompleted={() => {
          setSelectedIds([]);
          selectionAnchorRef.current = null;
          setMediaReloadTick((prev) => prev + 1);
          setCollectionsReloadTick((prev) => prev + 1);
        }}
        onError={setActionError}
      />

      <LibraryUploadModal
        open={uploadOpen}
        collections={collections}
        defaultCollectionId={current?.id}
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
        description="仅删除合集分组本身，合集内的图片仍会完整保留在私人图库中。"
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
