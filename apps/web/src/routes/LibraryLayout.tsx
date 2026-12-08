import type { AdminCollectionDTO, MediaCountsResponse, TagSummary } from '@shizuku/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';

import { CreateCollectionModal } from '../components/CreateCollectionModal';
import { ErrorState } from '../components/ErrorState';
import { LibraryShell, ROW_HEIGHT_RANGE, type LibraryNav } from '../components/LibraryShell';
import { UploadTray } from '../components/UploadTray';
import { DropZone } from '../components/ui/dropzone';
import { ApiClientError, apiClient, formatApiErrorMessage } from '../lib/api';
import { markAdminUnauthenticated } from '../lib/auth-store';
import { invalidateLibraryCache } from '../lib/library-cache';
import { subscribeLibraryMutated } from '../lib/library-events';
import {
  LibraryWorkspaceContext,
  type LibraryUploadScope,
  type LibraryWorkspaceContextValue,
} from '../lib/library-workspace-context';
import { useUploads } from '../lib/use-uploads';
import { useStoredNumber } from '../lib/view-mode';
import { useAdminGate } from './useAdminGate';

const DEFAULT_UPLOAD_SCOPE: LibraryUploadScope = {
  enabled: false,
  targetLabel: '图库',
};

function resolveActiveNav(pathname: string, viewParam: string | null): LibraryNav {
  if (pathname.startsWith('/library/settings')) {
    return 'settings';
  }
  if (pathname.startsWith('/library/collections/')) {
    return 'collection';
  }
  if (viewParam === 'unorganized' || viewParam === 'trash') {
    return viewParam;
  }
  return 'all';
}

/**
 * Persistent parent layout route for `/library`, `/library/collections/:slug`, and `/library/settings`.
 * Runs admin auth once, keeps sidebar / LayoutGroup / collections / counts / upload queue mounted
 * across all sub-route transitions with zero white flash.
 */
export function LibraryLayout() {
  const gate = useAdminGate();
  const location = useLocation();
  const navigate = useNavigate();
  const { slug } = useParams();
  const [searchParams] = useSearchParams();

  const [collections, setCollections] = useState<AdminCollectionDTO[]>([]);
  const [tags, setTags] = useState<TagSummary[]>([]);
  const [counts, setCounts] = useState<MediaCountsResponse | null>(null);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [metaReloadTick, setMetaReloadTick] = useState(0);
  const [mutationVersion, setMutationVersion] = useState(0);
  const [createColOpen, setCreateColOpen] = useState(false);

  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const [hasToolbar, setHasToolbar] = useState(false);
  const [isFetching, setIsFetching] = useState(false);

  const [uploadScope, setUploadScopeState] = useState<LibraryUploadScope>(DEFAULT_UPLOAD_SCOPE);
  const onSelectBatchRef = useRef<((mediaIds: string[]) => void) | undefined>(undefined);
  onSelectBatchRef.current = uploadScope.onSelectBatch;

  const [rowHeight, setRowHeight] = useStoredNumber(
    'shizuku:row-height',
    ROW_HEIGHT_RANGE.fallback,
    ROW_HEIGHT_RANGE.min,
    ROW_HEIGHT_RANGE.max,
  );

  const refreshMeta = useCallback(() => {
    setMetaReloadTick((prev) => prev + 1);
  }, []);

  const notifyMutation = useCallback(
    (options?: { readonly skipCacheInvalidate?: boolean }) => {
      if (!options?.skipCacheInvalidate) {
        invalidateLibraryCache();
      }
      setMetaReloadTick((prev) => prev + 1);
      setMutationVersion((prev) => prev + 1);
    },
    [],
  );

  const setUploadScope = useCallback((next: LibraryUploadScope) => {
    setUploadScopeState((prev) => {
      if (
        prev.enabled === next.enabled &&
        prev.collectionId === next.collectionId &&
        prev.targetLabel === next.targetLabel &&
        prev.onSelectBatch === next.onSelectBatch
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const handleUploadsSucceeded = useCallback(() => {
    notifyMutation();
  }, [notifyMutation]);

  const uploads = useUploads({
    enabled: gate.status === 'authenticated' && uploadScope.enabled,
    collectionId: uploadScope.collectionId,
    onSucceeded: handleUploadsSucceeded,
  });

  // React to mutations performed inside modal lightbox or external actions
  useEffect(() => {
    return subscribeLibraryMutated(() => {
      notifyMutation();
    });
  }, [notifyMutation]);

  // Fetch shared sidebar collections, tags, and main view counts once & refresh on mutations
  useEffect(() => {
    if (gate.status !== 'authenticated') {
      return;
    }
    const controller = new AbortController();
    setMetaError(null);

    Promise.all([
      apiClient.library.collections(controller.signal),
      apiClient.library.tags(controller.signal),
      apiClient.library.counts(controller.signal),
    ])
      .then(([colsRes, tagsRes, countsRes]) => {
        if (!controller.signal.aborted) {
          setCollections(colsRes.items);
          setTags(tagsRes.items);
          setCounts(countsRes);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 401) {
          markAdminUnauthenticated();
          void navigate('/login', { replace: true });
          return;
        }
        setMetaError(formatApiErrorMessage(err, '合集与标签清单加载失败，请重试'));
      });

    return () => controller.abort();
  }, [gate.status, metaReloadTick, navigate]);

  const workspaceValue = useMemo<LibraryWorkspaceContextValue>(
    () => ({
      collections,
      setCollections,
      tags,
      counts,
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
    }),
    [
      collections,
      counts,
      metaError,
      mutationVersion,
      notifyMutation,
      refreshMeta,
      rowHeight,
      setRowHeight,
      setUploadScope,
      tags,
      toolbarHost,
      uploads,
    ],
  );

  if (gate.status === 'checking') {
    return <div className="min-h-screen" data-testid="library-auth-checking" />;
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

  const activeNav = resolveActiveNav(location.pathname, searchParams.get('view'));
  const canSelectUploadedBatch = uploadScope.enabled && uploadScope.onSelectBatch !== undefined;

  return (
    <LibraryWorkspaceContext.Provider value={workspaceValue}>
      <div data-testid="library-layout" {...uploads.dropZone}>
        <LibraryShell
          collections={collections}
          counts={counts}
          activeNav={activeNav}
          activeCollectionSlug={slug}
          onOpenCreateCollection={() => setCreateColOpen(true)}
          toolbarHostRef={setToolbarHost}
          hasToolbar={hasToolbar}
          isFetching={isFetching}
        >
          <UploadTray
            uploads={uploads}
            onSelect={
              canSelectUploadedBatch
                ? (ids) => {
                    onSelectBatchRef.current?.(ids);
                  }
                : undefined
            }
          />
          <Outlet />
        </LibraryShell>

        <DropZone active={uploads.dragActive} target={uploadScope.targetLabel} />

        <CreateCollectionModal
          open={createColOpen}
          onClose={() => setCreateColOpen(false)}
          onCreated={() => refreshMeta()}
        />
      </div>
    </LibraryWorkspaceContext.Provider>
  );
}
