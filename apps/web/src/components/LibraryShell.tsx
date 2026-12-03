import type { AdminCollectionDTO, TagSummary } from '@shizuku/shared';
import {
  Folder,
  Globe,
  Grid2x2,
  Images,
  Inbox,
  Menu,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { createPanelTransition, useReducedMotionFlag } from '../lib/motion';
import { Drop } from './Drop';
import { Icon } from './Icon';
import { LibraryFilterMenu, type LibraryFilterState } from './LibraryFilterMenu';

import '../styles/library.css';

export type LibraryVisibilityFilter = 'all' | 'private' | 'public';
export type LibraryNav = 'all' | 'unorganized' | 'public' | 'trash' | 'collection' | 'settings';

export const ROW_HEIGHT_RANGE = { min: 110, max: 340, fallback: 188 } as const;

export interface LibraryShellProps {
  readonly collections: readonly AdminCollectionDTO[];
  readonly activeNav: LibraryNav;
  readonly activeCollectionSlug?: string;
  readonly onOpenCreateCollection: () => void;
  /** Left out on settings, which has nothing to search, size or add to. */
  readonly toolbar?: LibraryToolbarProps;
  readonly children: ReactNode;
}

export interface LibraryToolbarProps {
  readonly rowHeight: number;
  readonly onRowHeightChange: (next: number) => void;
  readonly onFilesChosen?: (files: File[]) => void;
  readonly search?: {
    readonly value: string;
    readonly onChange: (next: string) => void;
    readonly onSubmit: () => void;
  };
  readonly visibility?: {
    readonly value: LibraryVisibilityFilter;
    readonly onChange: (next: LibraryVisibilityFilter) => void;
  };
  readonly filter?: {
    readonly value: LibraryFilterState;
    readonly tags: readonly TagSummary[];
    readonly onChange: (next: LibraryFilterState) => void;
  };
}

const VISIBILITY_OPTIONS: ReadonlyArray<readonly [LibraryVisibilityFilter, ReactNode]> = [
  ['all', '全部'],
  ['private', '私密'],
  [
    'public',
    <>
      <Drop />
      已公开
    </>,
  ],
];

function LibraryToolbar({
  collections,
  toolbar,
}: {
  readonly collections: readonly AdminCollectionDTO[];
  readonly toolbar: LibraryToolbarProps;
}) {
  const { search, visibility, filter, rowHeight, onRowHeightChange, onFilesChosen } = toolbar;
  const searchRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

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
            placeholder="标题、标签、备注、图内文字"
            aria-label="搜索私库"
          />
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
            <kbd>⌘K</kbd>
          )}
        </form>
      )}

      {visibility && (
        <div role="group" aria-label="可见范围" className="sz-segments">
          {VISIBILITY_OPTIONS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={visibility.value === key}
              data-testid={`library-visibility-pill-${key}`}
              onClick={() => visibility.onChange(key)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <span className="flex-1" />

      <label className="sz-density" title="图片大小">
        <Grid2x2 size={15} strokeWidth={1.6} aria-hidden="true" />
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
          filter={filter.value}
          collections={collections}
          tags={filter.tags}
          onChange={filter.onChange}
        />
      )}

      {onFilesChosen && (
        <>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            data-testid="library-upload-btn"
            data-tone="primary"
            className="sz-btn sz-upload-btn"
            title="收图：也可以直接拖进来，或按 ⌘V 粘贴"
          >
            <Icon icon={Plus} />
            <span>收图</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            accept="image/jpeg,image/png,image/webp,image/gif,.heic,.heif"
            data-testid="upload-file-input"
            aria-label="选择要收的图片"
            onChange={(event) => {
              onFilesChosen(Array.from(event.target.files ?? []));
              event.target.value = '';
            }}
          />
        </>
      )}
    </>
  );
}

const NAV_ITEMS: ReadonlyArray<{
  readonly key: LibraryNav;
  readonly label: string;
  readonly to: string;
  readonly icon: LucideIcon;
}> = [
  { key: 'all', label: '全部', to: '/library', icon: Images },
  { key: 'unorganized', label: '未整理', to: '/library?view=unorganized', icon: Inbox },
  { key: 'public', label: '已公开', to: '/library?view=public', icon: Globe },
  { key: 'trash', label: '回收站', to: '/library?view=trash', icon: Trash2 },
];

export function LibraryShell({
  collections,
  activeNav,
  activeCollectionSlug,
  onOpenCreateCollection,
  toolbar,
  children,
}: LibraryShellProps) {
  const reducedMotion = useReducedMotionFlag();
  const transition = createPanelTransition(reducedMotion);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);

  const closeDrawer = () => {
    setDrawerOpen(false);
    requestAnimationFrame(() => menuRef.current?.focus({ preventScroll: true }));
  };

  useEffect(() => {
    if (!drawerOpen) {
      return;
    }
    drawerRef.current?.querySelector('a')?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const sidebar = (
    <>
      <div className="sz-side-head">
        <Link to="/library" aria-label="私库首页">
          <img src="/icon-light.svg" alt="" width={28} height={28} />
          Shizuku
        </Link>
        <Link to="/" aria-label="看公开图墙" title="看公开图墙" className="sz-icon-btn">
          <Icon icon={Globe} />
        </Link>
      </div>

      <nav aria-label="图库视图">
        {NAV_ITEMS.map((item) => (
          <Link
            key={item.key}
            to={item.to}
            onClick={() => setDrawerOpen(false)}
            aria-current={activeNav === item.key ? 'page' : undefined}
            data-testid={`library-nav-${item.key}`}
          >
            {item.key === 'public' ? (
              <span className="sz-side-icon">
                <Drop size={11} />
              </span>
            ) : (
              <Icon icon={item.icon} className="sz-side-icon" />
            )}
            <span>{item.label}</span>
          </Link>
        ))}
      </nav>

      <div className="sz-side-title">
        合集
        <button
          type="button"
          onClick={() => {
            setDrawerOpen(false);
            onOpenCreateCollection();
          }}
          aria-label="新建合集"
          title="新建合集"
          data-testid="create-collection-trigger"
          className="sz-icon-btn"
        >
          <Icon icon={Plus} />
        </button>
      </div>
      <nav aria-label="私库合集">
        {collections.map((col) => (
          <Link
            key={col.id}
            to={`/library/collections/${encodeURIComponent(col.slug)}`}
            onClick={() => setDrawerOpen(false)}
            aria-current={
              activeNav === 'collection' && activeCollectionSlug === col.slug ? 'page' : undefined
            }
          >
            {col.coverThumbUrl ? (
              <img src={col.coverThumbUrl} alt="" />
            ) : (
              <Icon icon={Folder} className="sz-side-icon" />
            )}
            <span>{col.name}</span>
            {col.visibility === 'public' && (
              <em title="公开合集">
                <Drop size={7} />
                <span className="sr-only">公开合集</span>
              </em>
            )}
            <i className="tabular-nums">{col.mediaCount}</i>
          </Link>
        ))}
      </nav>

      <nav aria-label="设置" className="sz-side-foot">
        <Link
          to="/library/settings"
          onClick={() => setDrawerOpen(false)}
          aria-current={activeNav === 'settings' ? 'page' : undefined}
        >
          <Icon icon={Settings} className="sz-side-icon" />
          <span>设置</span>
        </Link>
      </nav>
    </>
  );

  return (
    <div className="sz-library">
      <aside data-testid="library-sidebar" className="sz-side no-scrollbar">
        {sidebar}
      </aside>

      <AnimatePresence>
        {drawerOpen && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <motion.button
              type="button"
              aria-label="关闭侧栏"
              onClick={closeDrawer}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={transition}
              className="absolute inset-0 bg-scrim"
            />
            <motion.aside
              ref={drawerRef}
              role="dialog"
              aria-modal="true"
              aria-label="图库导航"
              data-testid="library-mobile-drawer"
              initial={reducedMotion ? { opacity: 0 } : { x: '-100%' }}
              animate={{ x: 0, opacity: 1 }}
              exit={reducedMotion ? { opacity: 0 } : { x: '-100%' }}
              transition={transition}
              className="sz-side sz-drawer no-scrollbar"
            >
              {sidebar}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      <div className="min-w-0">
        <header data-testid="library-topbar" className="sz-library-top" data-bare={!toolbar}>
          <button
            ref={menuRef}
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="打开侧栏"
            data-testid="library-drawer-trigger"
            className="sz-icon-btn lg:!hidden"
          >
            <Icon icon={Menu} />
          </button>
          {toolbar && <LibraryToolbar collections={collections} toolbar={toolbar} />}
        </header>
        <main className="sz-library-main">{children}</main>
      </div>
    </div>
  );
}
