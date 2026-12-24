import type { AdminCollectionDTO, MediaCountsResponse, TagSummary } from '@shizuku/shared';
import { ArrowUpRight, Checkbox, ChevronDown, LoaderCircle, Plus, Search, X } from 'kubai-icons-react/line';
import { LayoutGroup } from 'motion/react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { apiClient } from '../lib/api';
import type { LibraryWait } from '../lib/library-workspace-context';
import { settingsCache } from '../lib/settings-cache';
import { PHONE_QUERY, useMedia } from '../lib/use-media';
import { useTurnLink } from '../lib/use-turn-link';
import { BrandMark } from './BrandMark';
import { Drop } from './Drop';
import { DropNo, padCount } from './DropNo';
import { DropWait } from './DropWait';
import { FilePickButton } from './FilePickButton';
import { Icon } from './Icon';
import {
  LibraryFilterMenu,
  VISIBILITY_OPTIONS,
  type LibraryFilterState,
  type LibraryVisibilityChoice,
} from './LibraryFilterMenu';
import { Glide } from './ui/glide';
import { Segmented } from './ui/segmented';
import { ThemeMenu } from './ThemeMenu';
import { Sheet } from './ui/sheet';
import { Tip } from './ui/tooltip';

import '../styles/workbench.css';
import '../styles/library.css';
import '../styles/library-manage.css';

export type LibraryNav = 'all' | 'unorganized' | 'trash' | 'collection' | 'settings';

export const ROW_HEIGHT_RANGE = { min: 110, max: 340, fallback: 236 } as const;

/** A phone's search box is narrow: a short phrase that fits whole, never a list cut off in the middle. */
const PHONE_SEARCH_HINT = '搜索私库';

export interface LibrarySelectionToolbar {
  readonly picking: boolean;
  readonly selectedCount: number;
  readonly totalCount: number;
  readonly onTogglePicking: () => void;
  readonly onToggleSelectAll: () => void;
}

export interface LibraryToolbarProps {
  readonly rowHeight: number;
  readonly onRowHeightChange: (next: number) => void;
  readonly onFilesChosen?: (files: File[]) => void;
  readonly search?: {
    readonly value: string;
    readonly onChange: (next: string) => void;
    readonly onSubmit: () => void;
    readonly total?: number;
    readonly isFetching?: boolean;
  };
  readonly visibility?: LibraryVisibilityChoice;
  readonly filter?: {
    readonly value: LibraryFilterState;
    readonly tags: readonly TagSummary[];
    readonly onChange: (next: LibraryFilterState) => void;
    readonly onClearAll?: () => void;
    readonly hideCollections?: boolean;
  };
  readonly selection?: LibrarySelectionToolbar;
}

export interface LibraryShellProps {
  readonly collections: readonly AdminCollectionDTO[];
  readonly counts?: MediaCountsResponse | null;
  readonly activeNav: LibraryNav;
  readonly activeCollectionSlug?: string;
  readonly onOpenCreateCollection: () => void;
  /** Left out on settings, which has nothing to search, size or add to. */
  readonly toolbar?: LibraryToolbarProps;
  /** Portal host callback ref used by persistent LibraryLayout so child pages mount their own toolbar. */
  readonly toolbarHostRef?: (el: HTMLDivElement | null) => void;
  readonly hasToolbar?: boolean;
  /** A drop in the middle of the main area for the first wait; the top bar's hairline takes the blue for the rest. */
  readonly wait?: LibraryWait;
  readonly children: ReactNode;
}

export function LibraryToolbar({
  collections,
  toolbar,
}: {
  readonly collections: readonly AdminCollectionDTO[];
  readonly toolbar: LibraryToolbarProps;
}) {
  const { search, visibility, filter, selection, rowHeight, onRowHeightChange, onFilesChosen } =
    toolbar;
  const phone = useMedia(PHONE_QUERY);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && searchRef.current) {
        event.preventDefault();
        searchRef.current.focus({ preventScroll: true });
        searchRef.current.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const hasSearchText = Boolean(search && search.value.trim().length > 0);
  const inSelectionMode = Boolean(selection && (selection.picking || selection.selectedCount > 0));
  const allSelected = Boolean(
    selection && selection.totalCount > 0 && selection.selectedCount >= selection.totalCount,
  );

  // A phone has room for one thing at a time: while choosing, the bar is about the choice
  if (phone && selection && inSelectionMode) {
    return (
      <>
        <button
          type="button"
          onClick={selection.onTogglePicking}
          aria-label="取消选择"
          data-testid="library-select-mode-btn"
          data-active
          className="sz-icon-btn"
        >
          <Icon icon={X} />
        </button>
        <span className="sz-select-count tabular-nums" data-testid="library-select-count">
          {selection.selectedCount > 0 ? `已选 ${selection.selectedCount} 张` : '选择图片'}
        </span>
        <button
          type="button"
          onClick={selection.onToggleSelectAll}
          data-testid="library-select-all-btn"
          data-tone="quiet"
          className="sz-btn sz-select-all-btn"
        >
          {allSelected ? '取消全选' : '全选'}
        </button>
      </>
    );
  }

  return (
    <>
      {search && (
        <form
          className="sz-search"
          onSubmit={(event) => {
            event.preventDefault();
            search.onSubmit();
          }}
        >
          <Icon icon={Search} />
          <input
            ref={searchRef}
            type="search"
            value={search.value}
            onChange={(event) => search.onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                if (search.value) {
                  search.onChange('');
                } else {
                  searchRef.current?.blur();
                }
              }
            }}
            data-testid="library-search-input"
            placeholder={phone ? PHONE_SEARCH_HINT : '标题、标签、备注、图内文字'}
            aria-label="搜索私库"
          />
          {hasSearchText && search.isFetching && (
            <span
              className="sz-search-status"
              data-testid="library-search-loading"
              aria-label="正在搜索"
            >
              <Icon icon={LoaderCircle} size={14} strokeWidth={2} className="animate-spin" />
            </span>
          )}
          {hasSearchText && search.total !== undefined && !search.isFetching && (
            <span
              className="sz-search-count tabular-nums"
              data-testid="library-search-count"
            >
              {search.total} 张
            </span>
          )}
          {search.value ? (
            <button
              type="button"
              onClick={() => {
                search.onChange('');
                searchRef.current?.focus({ preventScroll: true });
              }}
              aria-label="清除搜索"
              data-testid="library-search-clear"
            >
              <Icon icon={X} />
            </button>
          ) : (
            <kbd className="sz-kbd">⌘K</kbd>
          )}
        </form>
      )}

      {visibility && (
        <Segmented
          label="可见范围"
          value={visibility.value}
          onChange={visibility.onChange}
          flow
          className="sz-visibility sz-seg-words"
          options={VISIBILITY_OPTIONS.map(([key, label]) => ({
            value: key,
            label,
            testId: `library-visibility-pill-${key}`,
          }))}
        />
      )}

      <span className="flex-1" />

      <label
        className="sz-density"
        style={
          {
            '--fill': `${((rowHeight - ROW_HEIGHT_RANGE.min) / (ROW_HEIGHT_RANGE.max - ROW_HEIGHT_RANGE.min)) * 100}%`,
          } as React.CSSProperties
        }
      >
        <input
          type="range"
          min={ROW_HEIGHT_RANGE.min}
          max={ROW_HEIGHT_RANGE.max}
          value={rowHeight}
          onChange={(event) => onRowHeightChange(Number(event.target.value))}
          data-testid="library-density"
          aria-label="图片大小"
        />
      </label>

      {filter && (
        <LibraryFilterMenu
          visibility={visibility}
          filter={filter.value}
          collections={collections}
          tags={filter.tags}
          onChange={filter.onChange}
          onClearAll={filter.onClearAll}
          hideCollections={filter.hideCollections}
        />
      )}

      {selection && selection.totalCount > 0 && (
        <>
          {inSelectionMode && (
            <button
              type="button"
              onClick={selection.onToggleSelectAll}
              data-testid="library-select-all-btn"
              data-tone="quiet"
              className="sz-btn sz-select-all-btn"
            >
              {allSelected ? '取消全选' : '全选'}
            </button>
          )}
          <Tip label={inSelectionMode ? '退出多选' : '多选图片'}>
            <button
              type="button"
              onClick={selection.onTogglePicking}
              aria-pressed={inSelectionMode}
              aria-label={inSelectionMode ? '取消选择' : '选择'}
              data-testid="library-select-mode-btn"
              data-active={inSelectionMode || undefined}
              className={phone ? 'sz-icon-btn sz-select-mode-btn' : 'sz-btn sz-select-mode-btn'}
              data-tone={phone ? undefined : 'quiet'}
            >
              {phone ? <Icon icon={Checkbox} /> : inSelectionMode && <Icon icon={X} />}
              {!phone && <span>{inSelectionMode ? '完成' : '选择'}</span>}
            </button>
          </Tip>
        </>
      )}

      {onFilesChosen && (
        <Tip label="也可以直接拖进来，或按 ⌘V 粘贴">
          <FilePickButton
            onFiles={onFilesChosen}
            inputTestId="upload-file-input"
            data-testid="library-upload-btn"
            data-tone="primary"
            className="sz-btn sz-upload-btn"
          >
            <Icon icon={Plus} />
            <span>收图</span>
          </FilePickButton>
        </Tip>
      )}
    </>
  );
}

let warming = false;

/** The pointer or focus is on its way to 设置: ask now, the answer usually lands before the click. */
function warmSettings(): void {
  if (warming || (settingsCache.storage && settingsCache.tokens && settingsCache.owner)) {
    return;
  }
  warming = true;
  // Each answer is kept on its own, so one failing does not throw away the others
  Promise.allSettled([
    apiClient.library.storage.list().then((storage) => (settingsCache.storage ??= storage)),
    apiClient.library.tokens().then((tokens) => (settingsCache.tokens ??= tokens.items)),
    apiClient.library.owner().then((owner) => (settingsCache.owner ??= owner)),
  ])
    // The page asks again on its own and shows any error there; this was only a head start
    .then((results) =>
      results.forEach((r) => r.status === 'rejected' && console.warn('[settings warm-up]', r.reason)),
    )
    .finally(() => {
      warming = false;
    });
}

const NAV_ITEMS: ReadonlyArray<{
  readonly key: 'all' | 'unorganized' | 'trash';
  readonly label: string;
  readonly to: string;
}> = [
  { key: 'all', label: '全部', to: '/library' },
  { key: 'unorganized', label: '未整理', to: '/library?view=unorganized' },
  { key: 'trash', label: '回收站', to: '/library?view=trash' },
];

/** What the phone's top bar calls the place it is in; the word opens the drawer, as 墙 does on the public wall. */
const PLACE_WORDS: Record<LibraryNav, string> = {
  all: '全部',
  unorganized: '未整理',
  trash: '回收站',
  collection: '合集',
  settings: '设置',
};

/** The short line of blue at the column's edge beside the current place; it glides when the place changes. */
function Here({ on }: { readonly on: boolean }) {
  return on ? <Glide layoutId="sz-side-here" className="sz-side-here" /> : null;
}

/** A count in the data voice, padded to three digits like a catalogue's; a screen reader hears the plain number. */
function Count({ n, testId }: { readonly n: number; readonly testId?: string }) {
  return (
    <>
      <span aria-hidden="true" className="sz-count" data-testid={testId}>
        {padCount(n)}
      </span>
      <span className="sr-only">{n} 张</span>
    </>
  );
}

export function LibraryShell({
  collections,
  counts,
  activeNav,
  activeCollectionSlug,
  onOpenCreateCollection,
  toolbar,
  toolbarHostRef,
  hasToolbar,
  wait = 'idle',
  children,
}: LibraryShellProps) {
  const backToWall = useTurnLink('/', 'out');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const group = useId();
  const showToolbar = hasToolbar ?? Boolean(toolbar);
  const hasRange = Boolean(counts && counts.all > 0);

  const sidebar = (inSheet: boolean) => (
    <LayoutGroup id={`${group}-${inSheet ? 'sheet' : 'side'}`}>
      <div className="sz-side-head">
        <Link to="/library" aria-label="私库首页" className="sz-side-brand">
          <BrandMark />
        </Link>
      </div>
      <p className="sz-side-sub">私库 · 只你看得见</p>

      <nav aria-label="图库视图">
        {NAV_ITEMS.map((item) => {
          const count = counts ? counts[item.key] : undefined;
          return (
            <Link
              key={item.key}
              to={item.to}
              onClick={() => setDrawerOpen(false)}
              aria-current={activeNav === item.key ? 'page' : undefined}
              data-testid={`library-nav-${item.key}`}
            >
              <Here on={activeNav === item.key} />
              <span>{item.label}</span>
              {count !== undefined && (
                <i className="sz-side-meta">
                  <Count n={count} testId={`library-nav-count-${item.key}`} />
                </i>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="sz-side-title">
        <span>
          合集
          {collections.length > 0 && <i className="sz-count">{String(collections.length).padStart(2, '0')}</i>}
        </span>
        <Tip label="新建合集" side="right">
          <button
            type="button"
            onClick={() => {
              setDrawerOpen(false);
              onOpenCreateCollection();
            }}
            aria-label="新建合集"
            data-testid="create-collection-trigger"
            className="sz-icon-btn"
          >
            <Icon icon={Plus} />
          </button>
        </Tip>
      </div>
      <nav aria-label="私库合集" className="sz-side-cols">
        {collections.map((col) => {
          const here = activeNav === 'collection' && activeCollectionSlug === col.slug;
          const isPublic = col.visibility === 'public';
          return (
            <Link
              key={col.id}
              to={`/library/collections/${encodeURIComponent(col.slug)}`}
              onClick={() => setDrawerOpen(false)}
              aria-current={here ? 'page' : undefined}
              data-public={isPublic || undefined}
              title={isPublic ? `${col.name}（公开合集，访客能看到）` : undefined}
            >
              <Here on={here} />
              {/* Blue and white like every picture in here; the current one, or one pointed at, develops */}
              <span className="sz-side-cover sz-cyan" aria-hidden="true">
                {col.coverThumbUrl && (
                  <>
                    <img src={col.coverThumbUrl} alt="" className="sz-mono" />
                    <img src={col.coverThumbUrl} alt="" className="sz-color" />
                  </>
                )}
              </span>
              <span className="sz-side-name">{col.name}</span>
              <i className="sz-side-meta">
                {isPublic && (
                  <span data-testid={`library-collection-public-${col.slug}`}>
                    <Drop size={8} />
                    <span className="sr-only">公开</span>
                  </span>
                )}
                <Count n={col.mediaCount} />
              </i>
            </Link>
          );
        })}
      </nav>

      <nav aria-label="更多" className="sz-side-foot">
        <Link to="/" data-testid="library-nav-public-wall" onClick={backToWall}>
          <span>公开图墙</span>
          <Icon icon={ArrowUpRight} size={14} trigger="none" className="sz-side-out" />
        </Link>
        <div className="sz-side-row">
          <Link
            to="/library/settings"
            onClick={() => setDrawerOpen(false)}
            onPointerEnter={warmSettings}
            onFocus={warmSettings}
            aria-current={activeNav === 'settings' ? 'page' : undefined}
            data-testid="library-nav-settings"
          >
            <Here on={activeNav === 'settings'} />
            <span>设置</span>
          </Link>
          <ThemeMenu />
        </div>
      </nav>
      <p
        className="sz-side-colophon"
        data-empty={hasRange ? undefined : ''}
        aria-hidden={hasRange ? undefined : true}
      >
        {hasRange && counts ? (
          <DropNo n={counts.all} from={1} said={`私库里共 ${counts.all} 张`} />
        ) : (
          '\u00A0'
        )}
      </p>
    </LayoutGroup>
  );

  return (
    <div className="sz-library">
      <aside data-testid="library-sidebar" className="sz-side no-scrollbar">
        {sidebar(false)}
      </aside>

      <Sheet
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="图库导航"
        testId="library-mobile-drawer"
      >
        <div className="sz-side sz-drawer">{sidebar(true)}</div>
      </Sheet>

      <div className="sz-library-body">
        <header data-testid="library-topbar" className="sz-library-top" data-bare={!showToolbar}>
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label={`${PLACE_WORDS[activeNav]}，打开侧栏`}
            data-testid="library-drawer-trigger"
            className="sz-place lg:!hidden"
          >
            <span className="sz-top-title">{PLACE_WORDS[activeNav]}</span>
            <Icon icon={ChevronDown} size={14} strokeWidth={1.75} trigger="none" />
          </button>
          {toolbar && <LibraryToolbar collections={collections} toolbar={toolbar} />}
          {toolbarHostRef && <div ref={toolbarHostRef} className="contents" />}
          <span
            className="sz-top-progress"
            data-testid="library-loading-bar"
            data-on={wait === 'again'}
            aria-hidden="true"
          />
        </header>
        <main className="sz-library-main">{children}</main>
        <DropWait waiting={wait === 'first'} />
      </div>
    </div>
  );
}
