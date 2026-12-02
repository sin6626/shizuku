import type { AdminCollectionDTO, TagSummary } from '@shizuku/shared';
import {
  Folder,
  Globe,
  Images,
  Inbox,
  Menu,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';

import {
  createPanelTransition,
  createPillTransition,
  useReducedMotionFlag,
} from '../lib/motion';
import { BrandMark } from './BrandMark';
import { Icon } from './Icon';
import { LibraryFilterMenu, type LibraryFilterState } from './LibraryFilterMenu';

export type LibraryVisibilityFilter = 'all' | 'private' | 'public';

export interface LibraryShellProps {
  readonly collections: readonly AdminCollectionDTO[];
  readonly tags?: readonly TagSummary[];
  readonly activeNav: 'all' | 'unorganized' | 'public' | 'trash' | 'collection' | 'settings';
  readonly activeCollectionSlug?: string;
  readonly visibilityFilter?: LibraryVisibilityFilter;
  readonly onVisibilityFilterChange?: (next: LibraryVisibilityFilter) => void;
  readonly searchValue?: string;
  readonly onSearchChange?: (next: string) => void;
  readonly onSearchSubmit?: () => void;
  readonly filter?: LibraryFilterState;
  readonly onFilterChange?: (next: LibraryFilterState) => void;
  readonly onOpenUpload?: () => void;
  readonly onOpenCreateCollection?: () => void;
  readonly headerTitle?: string;
  readonly children: ReactNode;
}

const MOBILE_PILL_ITEM =
  'inline-flex h-9 shrink-0 items-center rounded-full px-4 text-[14px] font-medium whitespace-nowrap transition duration-150 active:scale-[0.96]';
const MOBILE_PILL_ACTIVE = 'bg-[var(--color-accent-soft)] text-[#1D4ED8]';
const MOBILE_PILL_IDLE = 'text-[#6A6A6A] hover:text-[#181818]';

const VISIBILITY_OPTIONS: ReadonlyArray<{
  readonly key: LibraryVisibilityFilter;
  readonly label: string;
}> = [
  { key: 'all', label: '全部' },
  { key: 'private', label: '仅私密' },
  { key: 'public', label: '已公开' },
];

export function LibraryShell({
  collections,
  tags = [],
  activeNav,
  activeCollectionSlug,
  visibilityFilter = 'all',
  onVisibilityFilterChange,
  searchValue = '',
  onSearchChange,
  onSearchSubmit,
  filter = {},
  onFilterChange,
  onOpenUpload,
  onOpenCreateCollection,
  headerTitle,
  children,
}: LibraryShellProps) {
  const reducedMotion = useReducedMotionFlag();
  const pillTransition = createPillTransition(reducedMotion);
  const panelTransition = createPanelTransition(reducedMotion);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const location = useLocation();
  const mobileOnSettings = location.pathname.startsWith('/library/settings');

  const searchInputRef = useRef<HTMLInputElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);

  // Global ⌘K / Ctrl+K shortcut focuses the full-text/OCR search bar
  useEffect(() => {
    if (headerTitle) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        searchInputRef.current?.focus({ preventScroll: true });
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [headerTitle]);

  // Mobile/tablet drawer Esc close & focus return (0px scroll jump)
  useEffect(() => {
    if (!drawerOpen) {
      return;
    }
    drawerCloseRef.current?.focus({ preventScroll: true });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDrawerOpen(false);
        requestAnimationFrame(() => menuTriggerRef.current?.focus({ preventScroll: true }));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [drawerOpen]);

  const navItems = [
    { key: 'all' as const, label: '全部收藏', to: '/library', icon: Images },
    { key: 'unorganized' as const, label: '未整理', to: '/library?view=unorganized', icon: Inbox },
    { key: 'public' as const, label: '已公开', to: '/library?view=public', icon: Globe },
    { key: 'trash' as const, label: '回收站', to: '/library?view=trash', icon: Trash2 },
  ];

  const handleUploadClick = () => {
    setDrawerOpen(false);
    onOpenUpload?.();
  };

  const handleCreateCollectionClick = () => {
    setDrawerOpen(false);
    onOpenCreateCollection?.();
  };

  const renderSidebarContent = (isDrawer: boolean) => (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        <div className="flex h-8 items-center justify-between px-2">
          <BrandMark to="/library" />
          {isDrawer && (
            <button
              ref={drawerCloseRef}
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                requestAnimationFrame(() => menuTriggerRef.current?.focus({ preventScroll: true }));
              }}
              aria-label="关闭侧栏"
              data-testid="library-drawer-close"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-[#6A6A6A] hover:bg-[rgba(24,24,24,0.06)] hover:text-[#181818] xl:hidden"
            >
              <Icon icon={X} />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={handleUploadClick}
          data-testid={isDrawer ? 'drawer-upload-btn' : 'sidebar-upload-btn'}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] bg-[#1D4ED8] px-4 text-[14px] font-medium text-[#FFFFFF] transition-colors duration-150 hover:bg-[#1E40AF]"
        >
          <Icon icon={Plus} />
          <span>上传图片</span>
        </button>

        <nav aria-label="图库视图" className="space-y-1">
          {navItems.map((item) => {
            const isActive = activeNav === item.key;
            return (
              <Link
                key={item.key}
                to={item.to}
                onClick={() => setDrawerOpen(false)}
                aria-current={isActive ? 'page' : undefined}
                data-testid={`library-nav-${item.key}`}
                className={`flex h-10 items-center gap-3 rounded-[8px] px-3 text-[14px] transition-colors duration-150 ${
                  isActive
                    ? 'bg-[rgba(29,78,216,0.08)] font-medium text-[#1D4ED8]'
                    : 'font-normal text-[#181818] hover:bg-[rgba(24,24,24,0.05)]'
                }`}
              >
                <Icon icon={item.icon} className={isActive ? 'text-[#1D4ED8]' : 'text-[#6A6A6A]'} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="space-y-2">
          <div className="flex items-center justify-between px-3">
            <span className="text-[12px] font-medium text-[#6A6A6A]">合集</span>
            {onOpenCreateCollection && (
              <button
                type="button"
                onClick={handleCreateCollectionClick}
                aria-label="新建合集"
                title="新建合集"
                data-testid={isDrawer ? 'drawer-create-collection-trigger' : 'create-collection-trigger'}
                className="inline-flex h-6 w-6 items-center justify-center rounded-[8px] text-[#6A6A6A] hover:bg-[rgba(24,24,24,0.06)] hover:text-[#1D4ED8]"
              >
                <Icon icon={Plus} />
              </button>
            )}
          </div>
          <nav aria-label="私库合集" className="space-y-1">
            {collections.map((col) => {
              const isActive = activeNav === 'collection' && activeCollectionSlug === col.slug;
              return (
                <Link
                  key={col.id}
                  to={`/library/collections/${encodeURIComponent(col.slug)}`}
                  onClick={() => setDrawerOpen(false)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex h-10 items-center justify-between gap-2 rounded-[8px] px-3 text-[14px] transition-colors duration-150 ${
                    isActive
                      ? 'bg-[rgba(29,78,216,0.08)] font-medium text-[#1D4ED8]'
                      : 'font-normal text-[#181818] hover:bg-[rgba(24,24,24,0.05)]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <Icon
                      icon={Folder}
                      className={isActive ? 'text-[#1D4ED8]' : 'text-[#6A6A6A]'}
                    />
                    <span className="truncate">{col.name}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {col.visibility === 'public' && (
                      <span
                        title="公开合集"
                        aria-label="公开合集"
                        className="h-1.5 w-1.5 rounded-full bg-[#1D4ED8]"
                      />
                    )}
                    <span className="tabular-nums text-[12px] text-[#6A6A6A]">
                      {col.mediaCount}
                    </span>
                  </span>
                </Link>
              );
            })}
            {collections.length === 0 && (
              <div className="px-3 py-2 text-[14px] text-[#6A6A6A]">暂无合集</div>
            )}
          </nav>
        </div>
      </div>

      <div className="space-y-1 border-t border-[rgba(24,24,24,0.08)] pt-4">
        <Link
          to="/library/settings"
          onClick={() => setDrawerOpen(false)}
          aria-current={activeNav === 'settings' ? 'page' : undefined}
          className={`flex h-10 items-center gap-3 rounded-[8px] px-3 text-[14px] transition-colors duration-150 ${
            activeNav === 'settings'
              ? 'bg-[rgba(29,78,216,0.08)] font-medium text-[#1D4ED8]'
              : 'font-normal text-[#181818] hover:bg-[rgba(24,24,24,0.05)]'
          }`}
        >
          <Icon
            icon={Settings}
            className={activeNav === 'settings' ? 'text-[#1D4ED8]' : 'text-[#6A6A6A]'}
          />
          <span>设置与 API Token</span>
        </Link>
        <Link
          to="/"
          onClick={() => setDrawerOpen(false)}
          className="flex h-10 items-center gap-3 rounded-[8px] px-3 text-[14px] font-normal text-[#6A6A6A] transition-colors duration-150 hover:bg-[rgba(24,24,24,0.05)] hover:text-[#181818]"
        >
          <Icon icon={Globe} className="text-[#6A6A6A]" />
          <span>查看公开图墙</span>
        </Link>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full bg-[#FFFFFF] text-[#181818]">
      {/* Desktop 232px #F5F5F7 frameless sidebar */}
      <aside
        data-testid="library-sidebar"
        className="hidden w-[232px] shrink-0 bg-[#F5F5F7] xl:block"
      >
        <div className="sticky top-0 h-screen overflow-y-auto overscroll-contain">
          {renderSidebarContent(false)}
        </div>
      </aside>

      {/* Tablet/Mobile solid #FFFFFF drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <div className="fixed inset-0 z-40 flex xl:hidden">
            <motion.button
              type="button"
              aria-label="关闭导航抽屉"
              onClick={() => setDrawerOpen(false)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={panelTransition}
              className="fixed inset-0 bg-[rgba(24,24,24,0.2)]"
            />
            <motion.aside
              role="dialog"
              aria-modal="true"
              aria-label="图库导航"
              data-testid="library-mobile-drawer"
              initial={reducedMotion ? { opacity: 0 } : { x: -24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={reducedMotion ? { opacity: 0 } : { x: -24, opacity: 0 }}
              transition={panelTransition}
              className="relative z-10 h-full w-[264px] overflow-y-auto overscroll-contain bg-[#FFFFFF] shadow-[0_4px_16px_rgba(24,24,24,0.06)]"
            >
              {renderSidebarContent(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main pure-white canvas */}
      <div className="flex min-w-0 flex-1 flex-col bg-[#FFFFFF]">
        <header
          data-testid="library-topbar"
          className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-[rgba(24,24,24,0.08)] bg-[#FFFFFF] px-4 md:px-6 xl:px-8"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              ref={menuTriggerRef}
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="打开侧栏"
              data-testid="library-drawer-trigger"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] text-[#181818] hover:bg-[#F5F5F7] xl:hidden"
            >
              <Icon icon={Menu} />
            </button>

            {headerTitle ? (
              <h1 className="truncate text-[18px] font-semibold tracking-[-0.015em] text-[#181818]">
                {headerTitle}
              </h1>
            ) : (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  onSearchSubmit?.();
                }}
                className="flex h-10 w-full max-w-[380px] items-center gap-2 rounded-[8px] bg-[#F5F5F7] pr-1.5 pl-3 text-[14px] text-[#6A6A6A]"
              >
                <Icon icon={Search} className="text-[#6A6A6A]" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchValue}
                  onChange={(event) => onSearchChange?.(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      if (searchValue.length > 0) {
                        onSearchChange?.('');
                      } else {
                        searchInputRef.current?.blur();
                      }
                    }
                  }}
                  data-testid="library-search-input"
                  placeholder="搜索标题、备注或图内文字"
                  aria-label="搜索私库"
                  className="min-w-0 flex-1 bg-transparent text-[#181818] placeholder:text-[#6A6A6A] focus:outline-none"
                />
                {searchValue.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      onSearchChange?.('');
                      searchInputRef.current?.focus({ preventScroll: true });
                    }}
                    aria-label="清除搜索"
                    data-testid="library-search-clear"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[#6A6A6A] hover:bg-[rgba(24,24,24,0.06)] hover:text-[#181818]"
                  >
                    <Icon icon={X} />
                  </button>
                ) : (
                  <kbd className="mr-2 hidden rounded-[4px] bg-[#FFFFFF] px-2 py-1 font-mono text-[12px] leading-none text-[#6A6A6A] sm:inline-block">
                    ⌘K
                  </kbd>
                )}
              </form>
            )}
          </div>

          {!headerTitle && (
            <div className="flex shrink-0 items-center gap-2">
              <div
                role="tablist"
                aria-label="可见性筛选"
                className="hidden items-center gap-1 rounded-full bg-[#F5F5F7] p-1 md:flex"
              >
                {VISIBILITY_OPTIONS.map((opt) => {
                  const selected = visibilityFilter === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      data-testid={`library-visibility-pill-${opt.key}`}
                      onClick={() => onVisibilityFilterChange?.(opt.key)}
                      className={`relative rounded-full px-4 py-1 text-[14px] leading-6 font-medium transition-colors duration-200 ${
                        selected ? 'text-[#FFFFFF]' : 'text-[#6A6A6A] hover:text-[#181818]'
                      }`}
                    >
                      {selected && (
                        <motion.span
                          layoutId="library-visibility-pill"
                          transition={pillTransition}
                          className="absolute inset-0 rounded-full bg-[#1D4ED8]"
                        />
                      )}
                      <span className="relative z-10">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              {onFilterChange && (
                <LibraryFilterMenu
                  filter={filter}
                  collections={collections}
                  tags={tags}
                  onChange={onFilterChange}
                />
              )}
            </div>
          )}
        </header>

        <main className="flex-1 px-4 pt-6 pb-[calc(96px+env(safe-area-inset-bottom))] md:px-6 md:pb-8 xl:px-8">{children}</main>
      </div>

      {/* Mobile bottom floating pure-white pill bar (< 768px) */}
      <nav
        aria-label="移动端私库导航"
        data-testid="library-mobile-bottom-pill"
        data-mobile-nav=""
        className="fixed bottom-[calc(16px+env(safe-area-inset-bottom))] left-1/2 z-30 flex w-max -translate-x-1/2 transition-[opacity,visibility] duration-200 items-center gap-1 whitespace-nowrap rounded-full border border-[rgba(24,24,24,0.08)] bg-[#FFFFFF] p-2 shadow-[0_4px_16px_rgba(24,24,24,0.06)] md:hidden"
      >
        <Link
          to="/library"
          aria-current={mobileOnSettings ? undefined : 'page'}
          className={`${MOBILE_PILL_ITEM} ${mobileOnSettings ? MOBILE_PILL_IDLE : MOBILE_PILL_ACTIVE}`}
        >
          图库
        </Link>
        <Link
          to="/library/settings"
          aria-current={mobileOnSettings ? 'page' : undefined}
          className={`${MOBILE_PILL_ITEM} ${mobileOnSettings ? MOBILE_PILL_ACTIVE : MOBILE_PILL_IDLE}`}
        >
          设置
        </Link>
        <button
          type="button"
          onClick={handleUploadClick}
          data-testid="mobile-upload-btn"
          aria-label="上传图片"
          className="ml-1 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#1D4ED8] text-[#FFFFFF] transition duration-150 hover:bg-[#1E40AF] active:scale-[0.92]"
        >
          <Icon icon={Plus} />
        </button>
      </nav>
    </div>
  );
}
