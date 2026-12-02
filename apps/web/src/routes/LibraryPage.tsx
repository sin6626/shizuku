import type { AdminCollectionDTO, AdminMediaDTO, PublicMediaDTO, TagSummary } from '@shizuku/shared';
import { Upload, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

import { BatchSelectionBar } from '../components/BatchSelectionBar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CreateCollectionModal } from '../components/CreateCollectionModal';
import { ErrorState } from '../components/ErrorState';
import { Icon } from '../components/Icon';
import type { LibraryFilterState } from '../components/LibraryFilterMenu';
import { LibraryMasonryTile } from '../components/LibraryMasonryTile';
import { LibraryShell, type LibraryVisibilityFilter } from '../components/LibraryShell';
import { LibraryUploadModal } from '../components/LibraryUploadModal';
import { MasonryGrid } from '../components/MasonryGrid';
import { computeShiftSelectionRange } from '../lib/admin-helpers';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { subscribeLibraryMutated } from '../lib/library-events';
import type { LightboxRouteState, RectBox } from '../lib/lightbox-math';
import { extractClipboardImageFiles } from '../lib/upload';
import { useAdminGate } from './useAdminGate';

const PAGE_LIMIT = 40;

function mergeUniqueAdminMedia(
  previous: readonly AdminMediaDTO[],
  incoming: readonly AdminMediaDTO[],
): AdminMediaDTO[] {
  const seen = new Set(previous.map((item) => item.id));
  const merged = [...previous];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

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

export function LibraryPage() {
  const gate = useAdminGate();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') ?? 'all';
  const urlQuery = searchParams.get('q') ?? '';
  const isTrashView = view === 'trash';

  const [visibilityFilter, setVisibilityFilter] = useState<LibraryVisibilityFilter>('all');
  const [searchInput, setSearchInput] = useState(urlQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(urlQuery);
  const [filter, setFilter] = useState<LibraryFilterState>({});

  const [collections, setCollections] = useState<AdminCollectionDTO[]>([]);
  const [tags, setTags] = useState<TagSummary[]>([]);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [items, setItems] = useState<AdminMediaDTO[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [metaReloadTick, setMetaReloadTick] = useState(0);
  const [mediaReloadTick, setMediaReloadTick] = useState(0);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [pendingUploadFiles, setPendingUploadFiles] = useState<File[]>([]);
  const [createColOpen, setCreateColOpen] = useState(false);
  const [pageDragActive, setPageDragActive] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [purgeTarget, setPurgeTarget] = useState<AdminMediaDTO | null>(null);
  const [purgeBusy, setPurgeBusy] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);

  const dragDepthRef = useRef(0);
  const selectionAnchorRef = useRef<string | null>(null);
  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const orderedIds = useMemo(() => items.map((item) => item.id), [items]);

  // Clear selection when switching top-level views
  useEffect(() => {
    setSelectedIds([]);
    selectionAnchorRef.current = null;
  }, [view]);

  // Prune vanished IDs after reloads
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.length === 0) {
        return prev;
      }
      const present = new Set(items.map((item) => item.id));
      const next = prev.filter((id) => present.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [items]);

  // React to mutations performed inside the modal lightbox
  useEffect(() => {
    return subscribeLibraryMutated(() => {
      setMediaReloadTick((prev) => prev + 1);
      setMetaReloadTick((prev) => prev + 1);
    });
  }, []);

  // Escape exits selection mode when no modal dialog is open
  useEffect(() => {
    if (selectedIds.length === 0 || uploadOpen || createColOpen || purgeTarget !== null) {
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
  }, [createColOpen, purgeTarget, selectedIds.length, uploadOpen]);

  // Sync URL query param -> local search input when navigating
  useEffect(() => {
    setSearchInput(urlQuery);
    setDebouncedQuery(urlQuery);
  }, [urlQuery]);

  // Debounce live OCR/full-text search input (160ms)
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedQuery) {
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed);
      const next = new URLSearchParams(searchParams);
      if (trimmed.length > 0) {
        next.set('q', trimmed);
      } else {
        next.delete('q');
      }
      setSearchParams(next, { replace: true });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [debouncedQuery, searchInput, searchParams, setSearchParams]);

  const flushSearchImmediately = useCallback(() => {
    const trimmed = searchInput.trim();
    setDebouncedQuery(trimmed);
    const next = new URLSearchParams(searchParams);
    if (trimmed.length > 0) {
      next.set('q', trimmed);
    } else {
      next.delete('q');
    }
    setSearchParams(next, { replace: true });
  }, [searchInput, searchParams, setSearchParams]);

  // Global Ctrl+V / ⌘V image paste upload on /library
  useEffect(() => {
    if (gate.status !== 'authenticated') {
      return;
    }
    const handlePaste = (event: ClipboardEvent) => {
      const files = extractClipboardImageFiles(event.clipboardData);
      if (files.length === 0) {
        return;
      }
      event.preventDefault();
      setPendingUploadFiles(files);
      setUploadOpen(true);
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [gate.status]);

  // Load collections & tags for sidebar + cascading filter menu
  useEffect(() => {
    if (gate.status !== 'authenticated') {
      return;
    }
    const controller = new AbortController();
    setMetaError(null);

    Promise.all([
      apiClient.library.collections(controller.signal),
      apiClient.library.tags(controller.signal),
    ])
      .then(([colsRes, tagsRes]) => {
        if (!controller.signal.aborted) {
          setCollections(colsRes.items);
          setTags(tagsRes.items);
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
        setMetaError(formatApiErrorMessage(err, '合集与标签清单加载失败，请重试'));
      });

    return () => controller.abort();
  }, [gate.status, navigate, metaReloadTick]);

  // Load main private library masonry feed
  useEffect(() => {
    if (gate.status !== 'authenticated') {
      return;
    }
    loadMoreAbortRef.current?.abort();
    loadMoreAbortRef.current = null;
    setLoadingMore(false);

    const controller = new AbortController();
    setLoading(true);
    setMediaError(null);
    setLoadMoreError(null);

    const resolvedVisibility =
      view === 'public'
        ? 'public'
        : visibilityFilter === 'all'
          ? undefined
          : visibilityFilter;

    apiClient.library
      .media(
        {
          q: debouncedQuery || undefined,
          collection: filter.collectionSlug,
          tag: filter.tag,
          mediaType: filter.mediaType,
          unorganized: view === 'unorganized' ? true : undefined,
          visibility: resolvedVisibility,
          trash: isTrashView ? 'only' : 'exclude',
          limit: PAGE_LIMIT,
        },
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) {
          setItems(res.items);
          setNextCursor(res.nextCursor);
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

    return () => {
      controller.abort();
      loadMoreAbortRef.current?.abort();
      loadMoreAbortRef.current = null;
    };
  }, [
    gate.status,
    view,
    isTrashView,
    visibilityFilter,
    debouncedQuery,
    filter.collectionSlug,
    filter.tag,
    filter.mediaType,
    navigate,
    mediaReloadTick,
  ]);

  const handleLoadMore = useCallback(() => {
    if (!nextCursor || loadingMore) {
      return;
    }
    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;
    setLoadingMore(true);
    setLoadMoreError(null);

    const resolvedVisibility =
      view === 'public'
        ? 'public'
        : visibilityFilter === 'all'
          ? undefined
          : visibilityFilter;

    apiClient.library
      .media(
        {
          q: debouncedQuery || undefined,
          collection: filter.collectionSlug,
          tag: filter.tag,
          mediaType: filter.mediaType,
          unorganized: view === 'unorganized' ? true : undefined,
          visibility: resolvedVisibility,
          trash: isTrashView ? 'only' : 'exclude',
          cursor: nextCursor,
          limit: PAGE_LIMIT,
        },
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) {
          setItems((prev) => mergeUniqueAdminMedia(prev, res.items));
          setNextCursor(res.nextCursor);
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setLoadMoreError(formatApiErrorMessage(err, '加载更多图片失败，请重试'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingMore(false);
        }
      });
  }, [
    debouncedQuery,
    filter.collectionSlug,
    filter.mediaType,
    filter.tag,
    isTrashView,
    loadingMore,
    nextCursor,
    view,
    visibilityFilter,
  ]);

  useEffect(() => {
    if (!nextCursor || loadingMore || mediaError || loadMoreError) {
      return;
    }
    const target = sentinelRef.current;
    if (!target || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          handleLoadMore();
        }
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [handleLoadMore, loadMoreError, loadingMore, mediaError, nextCursor]);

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
      setSelectedIds((prev) => {
        if (prev.includes(targetItem.id)) {
          return prev.filter((id) => id !== targetItem.id);
        }
        return [...prev, targetItem.id];
      });
      selectionAnchorRef.current = targetItem.id;
    },
    [orderedIds],
  );

  const handleRestoreItem = useCallback(async (item: AdminMediaDTO) => {
    setActionError(null);
    try {
      await apiClient.library.restoreMedia(item.id);
      setMediaReloadTick((prev) => prev + 1);
      setMetaReloadTick((prev) => prev + 1);
    } catch (err: unknown) {
      setActionError(formatApiErrorMessage(err, '恢复图片失败，请重试'));
    }
  }, []);

  const handleConfirmPurgeItem = useCallback(async () => {
    if (!purgeTarget || purgeBusy) {
      return;
    }
    setPurgeBusy(true);
    setPurgeError(null);
    try {
      await apiClient.library.deleteMedia(purgeTarget.id, { permanent: true });
      setPurgeTarget(null);
      setMediaReloadTick((prev) => prev + 1);
      setMetaReloadTick((prev) => prev + 1);
    } catch (err: unknown) {
      setPurgeError(formatApiErrorMessage(err, '彻底删除失败，请重试'));
    } finally {
      setPurgeBusy(false);
    }
  }, [purgeBusy, purgeTarget]);

  const handleUploadSucceeded = useCallback(() => {
    setMediaReloadTick((prev) => prev + 1);
    setMetaReloadTick((prev) => prev + 1);
  }, []);

  const handleBatchCompleted = useCallback(() => {
    setSelectedIds([]);
    selectionAnchorRef.current = null;
    setMediaReloadTick((prev) => prev + 1);
    setMetaReloadTick((prev) => prev + 1);
  }, []);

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

  const displayedVisibilityPill: LibraryVisibilityFilter =
    view === 'public' ? 'public' : visibilityFilter;

  const handleVisibilityPillChange = (next: LibraryVisibilityFilter) => {
    setVisibilityFilter(next);
    if (view === 'public' && next !== 'public') {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('view');
      setSearchParams(nextParams, { replace: true });
    }
  };

  const handleRetryMedia = () => {
    setMediaReloadTick((prev) => prev + 1);
    if (metaError) {
      setMetaReloadTick((prev) => prev + 1);
    }
  };

  const hasActiveFilterChips = Boolean(filter.mediaType || filter.collectionSlug || filter.tag);
  const selectedCollection = filter.collectionSlug
    ? collections.find((c) => c.slug === filter.collectionSlug)
    : undefined;
  const selectionMode = selectedIds.length > 0;

  return (
    <div
      data-testid="library-page"
      data-view={activeNav}
      onDragEnter={(event) => {
        if (event.dataTransfer.types.includes('Files')) {
          dragDepthRef.current += 1;
          setPageDragActive(true);
        }
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault();
        }
      }}
      onDragLeave={() => {
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) {
          setPageDragActive(false);
        }
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) {
          return;
        }
        event.preventDefault();
        dragDepthRef.current = 0;
        setPageDragActive(false);
        const dropped = Array.from(event.dataTransfer.files);
        if (dropped.length > 0) {
          setPendingUploadFiles(dropped);
          setUploadOpen(true);
        }
      }}
    >
      <LibraryShell
        collections={collections}
        tags={tags}
        activeNav={activeNav}
        visibilityFilter={displayedVisibilityPill}
        onVisibilityFilterChange={handleVisibilityPillChange}
        searchValue={searchInput}
        onSearchChange={setSearchInput}
        onSearchSubmit={flushSearchImmediately}
        filter={filter}
        onFilterChange={setFilter}
        onOpenUpload={() => setUploadOpen(true)}
        onOpenCreateCollection={() => setCreateColOpen(true)}
      >
        {!mediaError && (metaError || actionError) && (
          <ErrorState
            compact
            message={(metaError ?? actionError)!}
            actionVariant={metaError ? 'retry' : 'dismiss'}
            actionLabel={metaError ? '重试' : '关闭'}
            onRetry={
              metaError ? () => setMetaReloadTick((prev) => prev + 1) : () => setActionError(null)
            }
          />
        )}

        {hasActiveFilterChips && !mediaError && (
          <div className="mb-6 flex flex-wrap items-center gap-2">
            {filter.mediaType && (
              <button
                type="button"
                onClick={() => setFilter((prev) => ({ ...prev, mediaType: undefined }))}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-[rgba(29,78,216,0.08)] pr-1 pl-3 text-[14px] font-medium text-[#1D4ED8] hover:bg-[rgba(29,78,216,0.14)]"
              >
                <span>{filter.mediaType === 'gif' ? '仅 GIF' : '仅静图'}</span>
                <Icon icon={X} />
              </button>
            )}
            {filter.collectionSlug && (
              <button
                type="button"
                onClick={() => setFilter((prev) => ({ ...prev, collectionSlug: undefined }))}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-[rgba(29,78,216,0.08)] pr-1 pl-3 text-[14px] font-medium text-[#1D4ED8] hover:bg-[rgba(29,78,216,0.14)]"
              >
                <span>{selectedCollection?.name ?? filter.collectionSlug}</span>
                <Icon icon={X} />
              </button>
            )}
            {filter.tag && (
              <button
                type="button"
                onClick={() => setFilter((prev) => ({ ...prev, tag: undefined }))}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-[rgba(29,78,216,0.08)] pr-1 pl-3 text-[14px] font-medium text-[#1D4ED8] hover:bg-[rgba(29,78,216,0.14)]"
              >
                <span>#{filter.tag}</span>
                <Icon icon={X} />
              </button>
            )}
          </div>
        )}

        {mediaError ? (
          <ErrorState message={mediaError} onRetry={handleRetryMedia} />
        ) : items.length > 0 ? (
          <div className={selectionMode ? 'pb-24' : undefined}>
            <MasonryGrid
              items={items}
              maxColumns={4}
              ariaLabel={isTrashView ? '回收站图片' : '私人图库'}
              testId="library-masonry"
              renderItem={(item) => (
                <LibraryMasonryTile
                  item={item}
                  onOpenLightbox={handleOpenLightbox}
                  onActionError={setActionError}
                  selected={selectedSet.has(item.id)}
                  selectionMode={selectionMode}
                  isTrashView={isTrashView}
                  onToggleSelect={handleToggleSelect}
                  onRestoreItem={isTrashView ? (target) => void handleRestoreItem(target) : undefined}
                  onRequestPurgeItem={
                    isTrashView
                      ? (target) => {
                          setPurgeError(null);
                          setPurgeTarget(target);
                        }
                      : undefined
                  }
                />
              )}
            />

            {loadMoreError && (
              <div className="mt-8">
                <ErrorState compact message={loadMoreError} onRetry={handleLoadMore} />
              </div>
            )}

            {nextCursor !== null && !loadMoreError && (
              <div ref={sentinelRef} className="mt-8 flex justify-center">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={loadingMore}
                  className="inline-flex h-10 items-center justify-center rounded-[8px] bg-[#F5F5F7] px-5 text-[14px] font-medium text-[#181818] hover:bg-[rgba(24,24,24,0.09)] disabled:opacity-60"
                >
                  {loadingMore ? '加载中…' : '加载更多'}
                </button>
              </div>
            )}
          </div>
        ) : !loading ? (
          <div
            data-testid="library-empty-state"
            className="flex min-h-[48vh] flex-col items-center justify-center gap-4 text-center"
          >
            <p className="text-[14px] text-[#6A6A6A]">
              {isTrashView
                ? '回收站为空'
                : debouncedQuery || hasActiveFilterChips
                  ? '未找到匹配图片'
                  : '当前视图暂无图片'}
            </p>
          </div>
        ) : null}
      </LibraryShell>

      <BatchSelectionBar
        selectedIds={selectedIds}
        collections={collections}
        isTrashView={isTrashView}
        onClearSelection={() => {
          setSelectedIds([]);
          selectionAnchorRef.current = null;
        }}
        onBatchCompleted={handleBatchCompleted}
        onError={setActionError}
      />

      {/* Full-viewport drag-drop affordance */}
      {pageDragActive && !uploadOpen && (
        <div
          data-testid="library-page-drop-overlay"
          className="pointer-events-none fixed inset-4 z-50 flex items-center justify-center rounded-[24px] border-2 border-dashed border-[#1D4ED8] bg-[rgba(255,255,255,0.92)]"
        >
          <div className="flex items-center gap-3 text-[16px] font-medium text-[#1D4ED8]">
            <Icon icon={Upload} />
            <span>松手上传到私人图库</span>
          </div>
        </div>
      )}

      <LibraryUploadModal
        open={uploadOpen}
        collections={collections}
        pendingFiles={pendingUploadFiles}
        onConsumePendingFiles={() => setPendingUploadFiles([])}
        onClose={() => setUploadOpen(false)}
        onUploadSucceeded={handleUploadSucceeded}
      />

      <CreateCollectionModal
        open={createColOpen}
        onClose={() => setCreateColOpen(false)}
        onCreated={() => setMetaReloadTick((prev) => prev + 1)}
      />

      <ConfirmDialog
        open={purgeTarget !== null}
        title="彻底删除这张图片？"
        description="彻底删除后将同步清理云端原图与缩略图文件，此操作无法恢复。"
        confirmLabel="彻底删除"
        tone="danger"
        busy={purgeBusy}
        errorMessage={purgeError}
        onConfirm={() => void handleConfirmPurgeItem()}
        onCancel={() => setPurgeTarget(null)}
      />
    </div>
  );
}
