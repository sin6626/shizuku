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
import { LayoutGroup } from 'motion/react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { PHONE_QUERY, useMedia } from '../lib/use-media';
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
import { Sheet } from './ui/sheet';
import { Tip } from './ui/tooltip';

import '../styles/library.css';
import '../styles/library-manage.css';

export type LibraryNav = 'all' | 'unorganized' | 'trash' | 'collection' | 'settings';

export const ROW_HEIGHT_RANGE = { min: 110, max: 340, fallback: 236 } as const;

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
  readonly visibility?: LibraryVisibilityChoice;
  readonly filter?: {
    readonly value: LibraryFilterState;
    readonly tags: readonly TagSummary[];
    readonly onChange: (next: LibraryFilterState) => void;
  };
}

function LibraryToolbar({
  collections,
  toolbar,
}: {
  readonly collections: readonly AdminCollectionDTO[];
  readonly toolbar: LibraryToolbarProps;
}) {
  const { search, visibility, filter, rowHeight, onRowHeightChange, onFilesChosen } = toolbar;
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
            placeholder={phone ? '标题、标签、备注' : '标题、标签、备注、图内文字'}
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
            <kbd className="sz-kbd">⌘K</kbd>
          )}
        </form>
      )}

      {visibility && (
        <Segmented
          label="可见范围"
          value={visibility.value}
          onChange={visibility.onChange}
          className="sz-visibility"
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
          visibility={visibility}
          filter={filter.value}
          collections={collections}
          tags={filter.tags}
          onChange={filter.onChange}
        />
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

const NAV_ITEMS: ReadonlyArray<{
  readonly key: LibraryNav;
  readonly label: string;
  readonly to: string;
  readonly icon: LucideIcon;
}> = [
  { key: 'all', label: '全部', to: '/library', icon: Images },
  { key: 'unorganized', label: '未整理', to: '/library?view=unorganized', icon: Inbox },
  { key: 'trash', label: '回收站', to: '/library?view=trash', icon: Trash2 },
];

/** The soft white tile under the current place; it glides when the place changes. */
function Here({ on }: { readonly on: boolean }) {
  return on ? <Glide layoutId="sz-side-here" className="sz-side-here" /> : null;
}

export function LibraryShell({
  collections,
  activeNav,
  activeCollectionSlug,
  onOpenCreateCollection,
  toolbar,
  children,
}: LibraryShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const group = useId();

  const sidebar = (inSheet: boolean) => (
    <LayoutGroup id={`${group}-${inSheet ? 'sheet' : 'side'}`}>
      <div className="sz-side-head">
        <Link to="/library" aria-label="私库首页" className="sz-side-brand">
          <img src="/icon-light.svg" alt="" width={30} height={30} />
          Shizuku
        </Link>
        <Tip label="看公开图墙">
          <Link to="/" aria-label="看公开图墙" className="sz-icon-btn">
            <Icon icon={Globe} />
          </Link>
        </Tip>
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
            <Here on={activeNav === item.key} />
            <Icon icon={item.icon} className="sz-side-icon" />
            <span>{item.label}</span>
          </Link>
        ))}
      </nav>

      <div className="sz-side-title">
        合集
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
      <nav aria-label="私库合集">
        {collections.map((col) => {
          const here = activeNav === 'collection' && activeCollectionSlug === col.slug;
          const link = (
            <Link
              key={col.id}
              to={`/library/collections/${encodeURIComponent(col.slug)}`}
              onClick={() => setDrawerOpen(false)}
              aria-current={here ? 'page' : undefined}
              data-public={col.visibility === 'public' || undefined}
            >
              <Here on={here} />
              {col.coverThumbUrl ? (
                <img src={col.coverThumbUrl} alt="" />
              ) : (
                <Icon icon={Folder} className="sz-side-icon" />
              )}
              <span>{col.name}</span>
              <i className="tabular-nums">{col.mediaCount}</i>
            </Link>
          );
          // The blue dot by the count says the collection is public; the tip says what that means
          return col.visibility === 'public' ? (
            <Tip key={col.id} side="right" label="公开合集：里面的图访客都能看到">
              {link}
            </Tip>
          ) : (
            link
          );
        })}
      </nav>

      <nav aria-label="设置" className="sz-side-foot">
        <Link
          to="/library/settings"
          onClick={() => setDrawerOpen(false)}
          aria-current={activeNav === 'settings' ? 'page' : undefined}
        >
          <Here on={activeNav === 'settings'} />
          <Icon icon={Settings} className="sz-side-icon" />
          <span>设置</span>
        </Link>
      </nav>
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
        <header data-testid="library-topbar" className="sz-library-top" data-bare={!toolbar}>
          <button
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
