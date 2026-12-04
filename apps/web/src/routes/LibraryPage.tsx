import type { AdminCollectionDTO, AdminMediaDTO, PublicMediaDTO, TagSummary } from '@shizuku/shared';
import { X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

import { BatchSelectionBar } from '../components/BatchSelectionBar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CreateCollectionModal } from '../components/CreateCollectionModal';
import { ErrorState } from '../components/ErrorState';
import type { LibraryFilterState } from '../components/LibraryFilterMenu';
import { LibraryGrid } from '../components/LibraryGrid';
import { LibraryNotice, type LibraryAnswer } from '../components/LibraryNotice';
import {
  LibraryShell,
  ROW_HEIGHT_RANGE,
  type LibraryVisibilityFilter,
} from '../components/LibraryShell';
import { DropOverlay, UploadTray } from '../components/UploadTray';
import { computeShiftSelectionRange } from '../lib/admin-helpers';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { FEED_PAGE_SIZE } from '../lib/gallery-layout';
import { subscribeLibraryMutated } from '../lib/library-events';
import { useLoadUntilShown } from '../lib/lightbox-context';
import type { LightboxRouteState, RectBox } from '../lib/lightbox-math';
import { useUploads } from '../lib/use-uploads';
import { useStoredNumber } from '../lib/view-mode';
import { useAdminGate } from './useAdminGate';

const PAGE_LIMIT = FEED_PAGE_SIZE;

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
  const [answered, setAnswered] = useState<LibraryAnswer | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const [metaReloadTick, setMetaReloadTick] = useState(0);
  const [mediaReloadTick, setMediaReloadTick] = useState(0);

  const [createColOpen, setCreateColOpen] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [purgeTarget, setPurgeTarget] = useState<AdminMediaDTO | null>(null);
  const [purgeBusy, setPurgeBusy] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);

  const selectionAnchorRef = useRef<string | null>(null);
  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const [rowHeight, setRowHeight] = useStoredNumber(
    'shizuku:row-height',
    ROW_HEIGHT_RANGE.fallback,
    ROW_HEIGHT_RANGE.min,
    ROW_HEIGHT_RANGE.max,
  );
  const reload = useCallback(() => {
    setMediaReloadTick((prev) => prev + 1);
    setMetaReloadTick((prev) => prev + 1);
  }, []);
  const uploads = useUploads({ enabled: gate.status === 'authenticated', onSucceeded: reload });

  // The trash has no visibility switch, so a choice made elsewhere must not hide anything in it.
  const resolvedVisibility =
    view === 'public'
      ? 'public'
      : visibilityFilter === 'all' || isTrashView
        ? undefined
        : visibilityFilter;
  const hasActiveFilterChips = Boolean(filter.mediaType || filter.collectionSlug || filter.tag);
  const filtered =
    hasActiveFilterChips || (view !== 'public' && resolvedVisibility !== undefined);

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
    return subscribeLibraryMutated(reload);
  }, [reload]);

  // Escape exits selection mode when no modal dialog is open
  useEffect(() => {
    if (selectedIds.length === 0 || createColOpen || purgeTarget !== null) {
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
  }, [createColOpen, purgeTarget, selectedIds.length]);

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

  const resetSearch = useCallback(() => {
    setSearchInput('');
    setDebouncedQuery('');
    setFilter({});
    setVisibilityFilter('all');
    const next = new URLSearchParams(searchParams);
    next.delete('q');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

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
    setMediaError(null);
    setLoadMoreError(null);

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
          setAnswered({ view, query: debouncedQuery, filtered });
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
    resolvedVisibility,
    filtered,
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
    resolvedVisibility,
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

  useLoadUntilShown(items, nextCursor && !loadingMore && !loadMoreError ? handleLoadMore : null);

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
      reload();
    } catch (err: unknown) {
      setActionError(formatApiErrorMessage(err, '恢复图片失败，请重试'));
    }
  }, [reload]);

  const handleConfirmPurgeItem = useCallback(async () => {
    if (!purgeTarget || purgeBusy) {
      return;
    }
    setPurgeBusy(true);
    setPurgeError(null);
    try {
      await apiClient.library.deleteMedia(purgeTarget.id, { permanent: true });
      setPurgeTarget(null);
      reload();
    } catch (err: unknown) {
      setPurgeError(formatApiErrorMessage(err, '彻底删除失败，请重试'));
    } finally {
      setPurgeBusy(false);
    }
  }, [purgeBusy, purgeTarget, reload]);

  const handleBatchCompleted = useCallback(() => {
    setSelectedIds([]);
    selectionAnchorRef.current = null;
    reload();
  }, [reload]);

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

  const selectedCollection = filter.collectionSlug
    ? collections.find((c) => c.slug === filter.collectionSlug)
    : undefined;
  const selectIds = (ids: string[]) => {
    setSelectedIds(ids);
    selectionAnchorRef.current = null;
  };
  const activeFilters = [
    filter.mediaType && {
      key: 'mediaType',
      label: filter.mediaType === 'gif' ? '动图' : '静图',
    },
    filter.collectionSlug && {
      key: 'collectionSlug',
      label: selectedCollection?.name ?? filter.collectionSlug,
    },
    filter.tag && { key: 'tag', label: `#${filter.tag}` },
  ].filter((entry) => typeof entry === 'object');

  return (
    <div data-testid="library-page" data-view={activeNav} {...uploads.dropZone}>
      <LibraryShell
        collections={collections}
        activeNav={activeNav}
        onOpenCreateCollection={() => setCreateColOpen(true)}
        toolbar={{
          rowHeight,
          onRowHeightChange: setRowHeight,
          onFilesChosen: isTrashView ? undefined : uploads.add,
          search: {
            value: searchInput,
            onChange: setSearchInput,
            onSubmit: flushSearchImmediately,
          },
          visibility: isTrashView
            ? undefined
            : { value: displayedVisibilityPill, onChange: handleVisibilityPillChange },
          filter: { value: filter, tags, onChange: setFilter },
        }}
      >
        {!mediaError && (metaError || actionError) && (
          <ErrorState
            compact
            message={(metaError ?? actionError)!}
            actionVariant={metaError ? 'retry' : 'dismiss'}
            onRetry={
              metaError ? () => setMetaReloadTick((prev) => prev + 1) : () => setActionError(null)
            }
          />
        )}

        <UploadTray uploads={uploads} onSelect={selectIds} />

        {hasActiveFilterChips && !mediaError && (
          <div className="sz-filters">
            {activeFilters.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter((prev) => ({ ...prev, [key]: undefined }))}
                aria-label={`清除筛选 ${label}`}
              >
                {label}
                <X size={13} strokeWidth={2} />
              </button>
            ))}
          </div>
        )}

        {mediaError ? (
          <ErrorState message={mediaError} onRetry={handleRetryMedia} />
        ) : items.length > 0 ? (
          <>
            <LibraryGrid
              items={items}
              arrangement={debouncedQuery ? 'search' : isTrashView ? 'flat' : 'days'}
              query={debouncedQuery}
              rowHeight={rowHeight}
              hasMore={nextCursor !== null}
              selectedIds={selectedSet}
              ariaLabel={isTrashView ? '回收站图片' : '私人图库'}
              testId="library-masonry"
              onOpenLightbox={handleOpenLightbox}
              onActionError={setActionError}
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
                  className="sz-btn"
                >
                  {loadingMore ? '加载中…' : '加载更多'}
                </button>
              </div>
            )}
          </>
        ) : answered?.view === view && (isTrashView || uploads.entries.length === 0) ? (
          <LibraryNotice answer={answered} onReset={resetSearch} onFiles={uploads.add} />
        ) : null}
      </LibraryShell>

      <BatchSelectionBar
        selectedIds={selectedIds}
        previewItems={items}
        collections={collections}
        isTrashView={isTrashView}
        onClearSelection={() => selectIds([])}
        onBatchCompleted={handleBatchCompleted}
        onError={setActionError}
      />

      <DropOverlay active={uploads.dragActive} target="图库" />

      <CreateCollectionModal
        open={createColOpen}
        onClose={() => setCreateColOpen(false)}
        onCreated={() => setMetaReloadTick((prev) => prev + 1)}
      />

      <ConfirmDialog
        open={purgeTarget !== null}
        title="彻底删除这张图片？"
        description="云端的原图和缩略图会一起删除，无法恢复。"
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
