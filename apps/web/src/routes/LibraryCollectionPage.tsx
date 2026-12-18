import {
  MediaTypeSchema,
  type AdminMediaDTO,
  type PublicMediaDTO,
} from '@shizuku/shared';
import { Check, Link2, MoreHorizontal, Pencil, Trash, X } from 'kubai-icons-react/line';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';

import { BatchSelectionBar, type BatchCompletedOptions } from '../components/BatchSelectionBar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Drop } from '../components/Drop';
import { EditCollectionModal } from '../components/EditCollectionModal';
import { ErrorState } from '../components/ErrorState';
import { Icon } from '../components/Icon';
import type { LibraryFilterState, LibraryVisibilityFilter } from '../components/LibraryFilterMenu';
import { LibraryGrid } from '../components/LibraryGrid';
import { AddPicturesNotice } from '../components/LibraryNotice';
import { LibraryToolbar } from '../components/LibraryShell';
import { LoadMore } from '../components/LoadMore';
import { NoMatchNotice } from '../components/Notice';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '../components/ui/menu';
import { Switch } from '../components/ui/switch';
import { Tip } from '../components/ui/tooltip';
import { computeShiftSelectionRange } from '../lib/admin-helpers';
import { apiClient, formatApiErrorMessage } from '../lib/api';
import { copyTextToClipboard } from '../lib/clipboard';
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

export function LibraryCollectionPage() {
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
  const { slug = '' } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQuery = searchParams.get('q') ?? '';

  const [searchInput, setSearchInput] = useState(urlQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(urlQuery);

  const visibilityParam = searchParams.get('visibility');
  const visibilityFilter: LibraryVisibilityFilter =
    visibilityParam === 'public' || visibilityParam === 'private' ? visibilityParam : 'all';
  const typeParam = MediaTypeSchema.safeParse(searchParams.get('type'));
  const tagParam = searchParams.get('tag') ?? undefined;
  const filter = useMemo<LibraryFilterState>(
    () => ({
      mediaType: typeParam.success ? typeParam.data : undefined,
      tag: tagParam,
    }),
    [typeParam.success, typeParam.data, tagParam],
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
    (next: LibraryFilterState) => writeFilters({ type: next.mediaType, tag: next.tag }),
    [writeFilters],
  );
  const clearAllFilters = useCallback(
    () => writeFilters({ visibility: undefined, type: undefined, tag: undefined }),
    [writeFilters],
  );

  const [actionError, setActionError] = useState<string | null>(null);
  const [editColOpen, setEditColOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [visibilityBusy, setVisibilityBusy] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [picking, setPicking] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectionAnchorRef = useRef<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const current = collections.find((c) => c.slug === slug) ?? null;
  const resolvedVisibility = visibilityFilter === 'all' ? undefined : visibilityFilter;
  const hasActiveFilterChips = Boolean(filter.mediaType || filter.tag);
  const filtered = hasActiveFilterChips || resolvedVisibility !== undefined;

  const feed = useLibraryFeed({
    scope: 'collection',
    collectionSlug: slug,
    visibility: resolvedVisibility,
    query: debouncedQuery,
    tag: filter.tag,
    mediaType: filter.mediaType,
    filtered,
    onlyPublic: false,
    arrangement: debouncedQuery ? 'search' : 'flat',
    mutationVersion,
    errorFallback: '合集图片加载失败，请稍后重试',
  });

  const { snapshot } = feed;
  const items = snapshot?.items ?? [];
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
      enabled: current !== null,
      collectionId: current?.id,
      targetLabel: `「${current?.name ?? slug}」`,
      onSelectBatch: selectIds,
    });
  }, [current, selectIds, setUploadScope, slug]);

  useEffect(() => {
    setPicking(false);
    setSelectedIds([]);
    selectionAnchorRef.current = null;
  }, [slug]);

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

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if ((!picking && selectedIds.length === 0) || editColOpen || deleteConfirmOpen) {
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
  }, [deleteConfirmOpen, editColOpen, picking, selectedIds.length]);

  useEffect(() => {
    setSearchInput(urlQuery);
    setDebouncedQuery(urlQuery);
  }, [urlQuery]);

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
    writeFilters({ q: undefined, visibility: undefined, type: undefined, tag: undefined }, true);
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
      setSelectedIds((prev) =>
        prev.includes(targetItem.id)
          ? prev.filter((id) => id !== targetItem.id)
          : [...prev, targetItem.id],
      );
      selectionAnchorRef.current = targetItem.id;
    },
    [orderedIds],
  );

  const handleOptimisticTrash = useCallback(
    (ids: readonly string[]) => {
      const handle = feed.optimisticRemove(ids);
      const removedItems = handle.removed.map((entry) => entry.item);
      const removedCount = removedItems.length;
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
                unorganized: prev.unorganized,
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
                    unorganized: prev.unorganized,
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
      notifyMutation();
      void navigate('/library', { replace: true });
    } catch (err: unknown) {
      setDeleteError(formatApiErrorMessage(err, '删除合集失败，请重试'));
    } finally {
      setDeleteBusy(false);
    }
  };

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

  const isPublic = current?.visibility === 'public';
  const currentSearchTotal =
    snapshot && snapshot.key === feed.activeKey ? snapshot.total : undefined;
  const activeFilters = [
    filter.mediaType && {
      key: 'mediaType',
      label: filter.mediaType === 'gif' ? '动图' : '静图',
    },
    filter.tag && { key: 'tag', label: `#${filter.tag}` },
  ].filter((entry) => typeof entry === 'object');
  const answeredCurrent = snapshot !== null && snapshot.key === feed.activeKey;

  return (
    <div data-testid="library-collection-page">
      {toolbarHost &&
        createPortal(
          <LibraryToolbar
            collections={collections}
            toolbar={{
              rowHeight,
              onRowHeightChange: setRowHeight,
              onFilesChosen: current
                ? (files) => uploads.add(files, current.id)
                : undefined,
              search: {
                value: searchInput,
                onChange: setSearchInput,
                onSubmit: flushSearchImmediately,
                total: currentSearchTotal,
                isFetching: feed.isFetching,
              },
              visibility: { value: visibilityFilter, onChange: setVisibilityFilter },
              filter: {
                value: filter,
                tags,
                onChange: setFilter,
                onClearAll: clearAllFilters,
                hideCollections: true,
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

      {current && (
        <div data-testid="collection-manage-bar" className="sz-collection-head">
          <div>
            <h1>{current.name}</h1>
            <p className="sz-collection-meta">
              <span className="sz-count">{current.mediaCount} 张</span>
              {current.description && <span>{current.description}</span>}
            </p>
          </div>
          <div className="sz-collection-actions">
            <label className="sz-public-toggle" data-public={isPublic}>
              <Drop size={10} />
              <span>{isPublic ? '已公开' : '仅自己可见'}</span>
              <Switch
                checked={isPublic}
                onCheckedChange={() => void handleToggleVisibility()}
                disabled={visibilityBusy}
                label="公开合集"
                testId="collection-visibility-toggle"
              />
            </label>
            {isPublic && (
              <Tip label={copiedLink ? '已复制' : '复制公开链接'}>
                <button
                  type="button"
                  onClick={() => void handleCopyPublicLink()}
                  aria-label="复制公开链接"
                  data-testid="collection-copy-public-link"
                  data-copied={copiedLink || undefined}
                  className="sz-icon-btn"
                >
                  <Icon icon={copiedLink ? Check : Link2} />
                </button>
              </Tip>
            )}
            <Menu>
              <Tip label="更多操作">
                <MenuTrigger
                  aria-label="合集操作"
                  data-testid="collection-more-btn"
                  className="sz-icon-btn"
                >
                  <Icon icon={MoreHorizontal} />
                </MenuTrigger>
              </Tip>
              <MenuContent aria-label="合集操作" align="end" className="w-[200px]">
                <MenuItem onClick={() => setEditColOpen(true)} data-testid="collection-edit-btn">
                  <Icon icon={Pencil} />
                  <span className="sz-menu-label">编辑合集</span>
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  onClick={() => {
                    setDeleteError(null);
                    setDeleteConfirmOpen(true);
                  }}
                  data-testid="collection-delete-btn"
                  className="sz-menu-danger"
                >
                  <Icon icon={Trash} />
                  <span className="sz-menu-label">删除合集</span>
                </MenuItem>
              </MenuContent>
            </Menu>
          </div>
        </div>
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
                <Icon icon={X} size={12} strokeWidth={2} />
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
            selectedIds={selectedSet}
            picking={picking}
            viewKey={snapshot.key}
            ariaLabel={current?.name ?? '合集图片'}
            testId="library-collection-masonry"
            onOpenLightbox={handleOpenLightbox}
            onActionError={setActionError}
            onToggleSelect={handleToggleSelect}
          />
          <LoadMore pages={feed.more} />
        </>
      ) : answeredCurrent ? (
        snapshot.query || snapshot.filtered ? (
          <NoMatchNotice
            title={snapshot.query ? `没有找到「${snapshot.query}」` : '没有符合筛选的图'}
            resetLabel={
              snapshot.query && snapshot.filtered
                ? '清空搜索和筛选'
                : snapshot.query
                  ? '清空搜索'
                  : '重置筛选'
            }
            onReset={resetSearch}
            testId="library-empty-state"
          />
        ) : (
          <AddPicturesNotice
            title="这个合集还没有图"
            onFiles={(files) => uploads.add(files, current?.id ?? null)}
          />
        )
      ) : null}

      <BatchSelectionBar
        selectedIds={selectedIds}
        previewItems={items}
        total={snapshot?.total ?? items.length}
        collections={collections}
        currentCollectionId={current?.id}
        totalCount={items.length}
        onToggleSelectAll={handleToggleSelectAll}
        onOptimisticTrash={handleOptimisticTrash}
        onClearSelection={() => selectIds([])}
        onBatchCompleted={handleBatchCompleted}
        onError={setActionError}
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
