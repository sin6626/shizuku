import {
  MediaTypeSchema,
  type AdminMediaDTO,
  type PublicMediaDTO,
} from '@shizuku/shared';
import { X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

import { BatchSelectionBar, type BatchCompletedOptions } from '../components/BatchSelectionBar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorState } from '../components/ErrorState';
import type { LibraryFilterState, LibraryVisibilityFilter } from '../components/LibraryFilterMenu';
import { LibraryGrid } from '../components/LibraryGrid';
import { LibraryNotice, type LibraryAnswer } from '../components/LibraryNotice';
import { LibraryToolbar } from '../components/LibraryShell';
import { LoadMore } from '../components/LoadMore';
import { computeShiftSelectionRange } from '../lib/admin-helpers';
import { apiClient, formatApiErrorMessage } from '../lib/api';
import { useLibraryFeed } from '../lib/use-library-feed';
import { useLibraryWorkspace } from '../lib/library-workspace-context';
import type { LightboxRouteState, RectBox } from '../lib/lightbox-math';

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
  const {
    collections,
    setCollections,
    tags,
    setCounts,
    metaError,
    refreshMeta,
    mutationVersion,
    notifyMutation,
    uploads,
    setUploadScope,
    toolbarHost,
    setHasToolbar,
    setIsFetching,
    rowHeight,
    setRowHeight,
  } = useLibraryWorkspace();

  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') ?? 'all';
  const urlQuery = searchParams.get('q') ?? '';
  const scope = view === 'unorganized' || view === 'trash' ? view : 'all';
  const isTrashView = scope === 'trash';

  const [searchInput, setSearchInput] = useState(urlQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(urlQuery);

  // Filters live in the address, so a refresh keeps them and Back takes the last one off
  const visibilityParam = searchParams.get('visibility');
  const visibilityFilter: LibraryVisibilityFilter =
    visibilityParam === 'public' || visibilityParam === 'private' ? visibilityParam : 'all';
  const typeParam = MediaTypeSchema.safeParse(searchParams.get('type'));
  const collectionParam = searchParams.get('collection') ?? undefined;
  const tagParam = searchParams.get('tag') ?? undefined;
  const filter = useMemo<LibraryFilterState>(
    () => ({
      mediaType: typeParam.success ? typeParam.data : undefined,
      collectionSlug: collectionParam,
      tag: tagParam,
    }),
    [typeParam.success, typeParam.data, collectionParam, tagParam],
  );

  const writeFilters = useCallback(
    (patch: Readonly<Record<string, string | undefined>>, replace = false) =>
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(patch)) {
            if (value) {
              next.set(key, value);
            } else {
              next.delete(key);
            }
          }
          return next;
        },
        { replace },
      ),
    [setSearchParams],
  );

  const setVisibilityFilter = useCallback(
    (next: LibraryVisibilityFilter) =>
      writeFilters({ visibility: next === 'all' ? undefined : next }),
    [writeFilters],
  );
  const setFilter = useCallback(
    (next: LibraryFilterState) =>
      writeFilters({ type: next.mediaType, collection: next.collectionSlug, tag: next.tag }),
    [writeFilters],
  );
  const clearAllFilters = useCallback(
    () =>
      writeFilters({
        visibility: undefined,
        type: undefined,
        collection: undefined,
        tag: undefined,
      }),
    [writeFilters],
  );

  const [actionError, setActionError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [purgeTarget, setPurgeTarget] = useState<AdminMediaDTO | null>(null);
  const [purgeBusy, setPurgeBusy] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);
  const selectionAnchorRef = useRef<string | null>(null);

  // The trash has no visibility switch, so a choice made elsewhere must not hide anything in it.
  const resolvedVisibility =
    visibilityFilter === 'all' || isTrashView ? undefined : visibilityFilter;
  const hasActiveFilterChips = Boolean(filter.mediaType || filter.collectionSlug || filter.tag);
  const filtered = hasActiveFilterChips || resolvedVisibility !== undefined;
  const onlyPublic = resolvedVisibility === 'public' && !hasActiveFilterChips;
  const targetArrangement = debouncedQuery ? 'search' : isTrashView ? 'flat' : 'days';

  const feed = useLibraryFeed({
    scope,
    collectionSlug: filter.collectionSlug,
    visibility: resolvedVisibility,
    query: debouncedQuery,
    tag: filter.tag,
    mediaType: filter.mediaType,
    filtered,
    onlyPublic,
    arrangement: targetArrangement,
    mutationVersion,
    errorFallback: '图库列表加载失败，请稍后重试',
  });

  const { snapshot } = feed;
  const items = snapshot?.items ?? [];
  const renderedIsTrash = snapshot ? snapshot.scope === 'trash' : isTrashView;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const orderedIds = useMemo(() => items.map((item) => item.id), [items]);

  const selectIds = useCallback((ids: string[]) => {
    setSelectedIds(ids);
    if (ids.length === 0) {
      setPicking(false);
    }
    selectionAnchorRef.current = null;
  }, []);

  const handleTogglePicking = useCallback(() => {
    setPicking((prev) => {
      if (prev || selectedIds.length > 0) {
        setSelectedIds([]);
        selectionAnchorRef.current = null;
        return false;
      }
      return true;
    });
  }, [selectedIds.length]);

  const handleToggleSelectAll = useCallback(() => {
    if (orderedIds.length === 0) {
      return;
    }
    setPicking(true);
    setSelectedIds((prev) => (prev.length >= orderedIds.length ? [] : orderedIds));
    selectionAnchorRef.current = null;
  }, [orderedIds]);

  // Wire persistent shell toolbar presence, fetching bar, and upload scope
  useEffect(() => {
    setHasToolbar(true);
    return () => setHasToolbar(false);
  }, [setHasToolbar]);

  useEffect(() => {
    setIsFetching(feed.isFetching);
    return () => setIsFetching(false);
  }, [feed.isFetching, setIsFetching]);

  useEffect(() => {
    setUploadScope({
      enabled: !isTrashView,
      collectionId: undefined,
      targetLabel: '图库',
      onSelectBatch: isTrashView ? undefined : selectIds,
    });
  }, [isTrashView, selectIds, setUploadScope]);

  // Clear selection when switching top-level views
  useEffect(() => {
    setPicking(false);
    setSelectedIds([]);
    selectionAnchorRef.current = null;
  }, [scope]);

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

  // Escape exits selection mode when no modal dialog is open
  useEffect(() => {
    if ((!picking && selectedIds.length === 0) || purgeTarget !== null) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        setPicking(false);
        setSelectedIds([]);
        selectionAnchorRef.current = null;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [picking, purgeTarget, selectedIds.length]);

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
    writeFilters(
      { q: undefined, visibility: undefined, type: undefined, collection: undefined, tag: undefined },
      true,
    );
  }, [writeFilters]);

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

  const handleOptimisticTrash = useCallback(
    (ids: readonly string[]) => {
      const handle = feed.optimisticRemove(ids);
      const removedItems = handle.removed.map((entry) => entry.item);
      const removedCount = removedItems.length;
      const unorgCount = removedItems.filter((item) => item.collectionIds.length === 0).length;
      const collectionDeltas = new Map<string, number>();
      for (const item of removedItems) {
        for (const colId of item.collectionIds) {
          collectionDeltas.set(colId, (collectionDeltas.get(colId) ?? 0) + 1);
        }
      }

      if (removedCount > 0) {
        setCounts((prev) =>
          prev
            ? {
                all: Math.max(0, prev.all - removedCount),
                unorganized: Math.max(0, prev.unorganized - unorgCount),
                trash: prev.trash + removedCount,
              }
            : prev,
        );
        if (collectionDeltas.size > 0) {
          setCollections((prev) =>
            prev.map((col) => {
              const delta = collectionDeltas.get(col.id);
              return delta ? { ...col, mediaCount: Math.max(0, col.mediaCount - delta) } : col;
            }),
          );
        }
      }

      let restored = false;
      return {
        restoreOptimistic: () => {
          if (restored) {
            return;
          }
          restored = true;
          handle.restoreOptimistic();
          if (removedCount > 0) {
            setCounts((prev) =>
              prev
                ? {
                    all: prev.all + removedCount,
                    unorganized: prev.unorganized + unorgCount,
                    trash: Math.max(0, prev.trash - removedCount),
                  }
                : prev,
            );
            if (collectionDeltas.size > 0) {
              setCollections((prev) =>
                prev.map((col) => {
                  const delta = collectionDeltas.get(col.id);
                  return delta ? { ...col, mediaCount: col.mediaCount + delta } : col;
                }),
              );
            }
          }
        },
      };
    },
    [feed, setCollections, setCounts],
  );

  const handleRestoreItem = useCallback(
    async (item: AdminMediaDTO) => {
      setActionError(null);
      const handle = feed.optimisticRemove([item.id]);
      try {
        await apiClient.library.restoreMedia(item.id);
        refreshMeta();
      } catch (err: unknown) {
        handle.restoreOptimistic();
        setActionError(formatApiErrorMessage(err, '恢复图片失败，请重试'));
      }
    },
    [feed, refreshMeta],
  );

  const handleConfirmPurgeItem = useCallback(async () => {
    if (!purgeTarget || purgeBusy) {
      return;
    }
    setPurgeBusy(true);
    setPurgeError(null);
    try {
      await apiClient.library.deleteMedia(purgeTarget.id, { permanent: true });
      setPurgeTarget(null);
      notifyMutation();
    } catch (err: unknown) {
      setPurgeError(formatApiErrorMessage(err, '彻底删除失败，请重试'));
    } finally {
      setPurgeBusy(false);
    }
  }, [notifyMutation, purgeBusy, purgeTarget]);

  const handleBatchCompleted = useCallback(
    (options?: BatchCompletedOptions) => {
      setPicking(false);
      setSelectedIds([]);
      selectionAnchorRef.current = null;
      if (options?.optimisticHandled) {
        refreshMeta();
        return;
      }
      notifyMutation();
    },
    [notifyMutation, refreshMeta],
  );

  const handleRetryMedia = () => {
    feed.retry();
    if (metaError) {
      refreshMeta();
    }
  };

  const selectedCollection = filter.collectionSlug
    ? collections.find((c) => c.slug === filter.collectionSlug)
    : undefined;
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

  const currentSearchTotal =
    snapshot && snapshot.key === feed.activeKey ? snapshot.total : undefined;
  const answered: LibraryAnswer | null =
    snapshot && snapshot.key === feed.activeKey
      ? {
          view: snapshot.scope,
          query: snapshot.query,
          filtered: snapshot.filtered,
          onlyPublic: snapshot.onlyPublic,
        }
      : null;

  return (
    <div data-testid="library-page" data-view={scope}>
      {toolbarHost &&
        createPortal(
          <LibraryToolbar
            collections={collections}
            toolbar={{
              rowHeight,
              onRowHeightChange: setRowHeight,
              onFilesChosen: isTrashView ? undefined : (files) => uploads.add(files, null),
              search: {
                value: searchInput,
                onChange: setSearchInput,
                onSubmit: flushSearchImmediately,
                total: currentSearchTotal,
                isFetching: feed.isFetching,
              },
              visibility: isTrashView
                ? undefined
                : { value: visibilityFilter, onChange: setVisibilityFilter },
              filter: {
                value: filter,
                tags,
                onChange: setFilter,
                onClearAll: clearAllFilters,
              },
              selection: {
                picking,
                selectedCount: selectedIds.length,
                totalCount: items.length,
                onTogglePicking: handleTogglePicking,
                onToggleSelectAll: handleToggleSelectAll,
              },
            }}
          />,
          toolbarHost,
        )}

      {!feed.error && (metaError || actionError) && (
        <ErrorState
          compact
          message={(metaError ?? actionError)!}
          actionVariant={metaError ? 'retry' : 'dismiss'}
          onRetry={metaError ? refreshMeta : () => setActionError(null)}
        />
      )}

      {hasActiveFilterChips && !feed.error && (
        <div className="sz-filters">
          {activeFilters.map(({ key, label }) => (
            <span key={key} className="sz-chip">
              {label}
              <button
                type="button"
                onClick={() => setFilter({ ...filter, [key]: undefined })}
                aria-label={`清除筛选 ${label}`}
              >
                <X size={12} strokeWidth={2} />
              </button>
            </span>
          ))}
        </div>
      )}

      {feed.error ? (
        <ErrorState message={feed.error} onRetry={handleRetryMedia} />
      ) : snapshot && items.length > 0 ? (
        <>
          <LibraryGrid
            items={items}
            collections={collections}
            arrangement={snapshot.arrangement}
            query={snapshot.query}
            rowHeight={rowHeight}
            hasMore={feed.more.hasMore}
            selectedIds={selectedSet}
            picking={picking}
            viewKey={snapshot.key}
            ariaLabel={renderedIsTrash ? '回收站图片' : '私人图库'}
            testId="library-masonry"
            onOpenLightbox={handleOpenLightbox}
            onActionError={setActionError}
            onToggleSelect={handleToggleSelect}
            onRestoreItem={
              renderedIsTrash ? (target) => void handleRestoreItem(target) : undefined
            }
            onRequestPurgeItem={
              renderedIsTrash
                ? (target) => {
                    setPurgeError(null);
                    setPurgeTarget(target);
                  }
                : undefined
            }
          />

          <LoadMore pages={feed.more} />
        </>
      ) : answered && (isTrashView || uploads.entries.length === 0) ? (
        <LibraryNotice
          answer={answered}
          onReset={resetSearch}
          onFiles={(files) => uploads.add(files, null)}
        />
      ) : null}

      <BatchSelectionBar
        selectedIds={selectedIds}
        previewItems={items}
        collections={collections}
        isTrashView={renderedIsTrash}
        totalCount={items.length}
        onToggleSelectAll={handleToggleSelectAll}
        onOptimisticTrash={renderedIsTrash ? undefined : handleOptimisticTrash}
        onClearSelection={() => selectIds([])}
        onBatchCompleted={handleBatchCompleted}
        onError={setActionError}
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
