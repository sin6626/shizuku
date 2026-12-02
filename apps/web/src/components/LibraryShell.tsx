import type { AdminCollectionDTO } from '@shizuku/shared';
import {
  Folder,
  Globe,
  Images,
  Inbox,
  Menu,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Link, useLocation } from 'react-router';

import { createPillTransition, useReducedMotionFlag } from '../lib/motion';
import { BrandMark } from './BrandMark';
import { Icon } from './Icon';

export type LibraryVisibilityFilter = 'all' | 'private' | 'public';

export interface LibraryShellProps {
  readonly collections: readonly AdminCollectionDTO[];
  readonly activeNav: 'all' | 'unorganized' | 'public' | 'trash' | 'collection' | 'settings';
  readonly activeCollectionSlug?: string;
  readonly visibilityFilter?: LibraryVisibilityFilter;
  readonly onVisibilityFilterChange?: (next: LibraryVisibilityFilter) => void;
  readonly headerTitle?: string;
  readonly children: ReactNode;
}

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
  activeNav,
  activeCollectionSlug,
  visibilityFilter = 'all',
  onVisibilityFilterChange,
  headerTitle,
  children,
}: LibraryShellProps) {
  const reducedMotion = useReducedMotionFlag();
  const pillTransition = createPillTransition(reducedMotion);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const location = useLocation();

  const navItems = [
    { key: 'all' as const, label: '全部收藏', to: '/library', icon: Images },
    { key: 'unorganized' as const, label: '未整理', to: '/library?view=unorganized', icon: Inbox },
    { key: 'public' as const, label: '已公开', to: '/library?view=public', icon: Globe },
    { key: 'trash' as const, label: '回收站', to: '/library?view=trash', icon: Trash2 },
  ];

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="space-y-6">
        <div className="flex h-8 items-center justify-between px-2">
          <BrandMark to="/library" />
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label="关闭侧栏"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-[#6A6A6A] hover:bg-[rgba(24,24,24,0.06)] hover:text-[#181818] xl:hidden"
          >
            <Icon icon={X} />
          </button>
        </div>

        <button
          type="button"
          data-testid="sidebar-upload-btn"
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[8px] bg-[#1D4ED8] px-4 text-[14px] font-medium text-[#FFFFFF] hover:bg-[#1E40AF]"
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
                className={`flex h-10 items-center gap-3 rounded-[8px] px-3 text-[14px] ${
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
          <div className="px-3 text-[12px] font-medium text-[#6A6A6A]">合集</div>
          <nav aria-label="私库合集" className="space-y-1">
            {collections.map((col) => {
              const isActive = activeNav === 'collection' && activeCollectionSlug === col.slug;
              return (
                <Link
                  key={col.id}
                  to={`/library/collections/${encodeURIComponent(col.slug)}`}
                  onClick={() => setDrawerOpen(false)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex h-10 items-center justify-between gap-2 rounded-[8px] px-3 text-[14px] ${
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
                  <span className="tabular-nums text-[12px] text-[#6A6A6A]">{col.mediaCount}</span>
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
          className={`flex h-10 items-center gap-3 rounded-[8px] px-3 text-[14px] ${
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
          className="flex h-10 items-center gap-3 rounded-[8px] px-3 text-[14px] font-normal text-[#6A6A6A] hover:bg-[rgba(24,24,24,0.05)] hover:text-[#181818]"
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
        <div className="sticky top-0 h-screen overflow-y-auto">{renderSidebarContent()}</div>
      </aside>

      {/* Tablet/Mobile solid #FFFFFF drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 flex xl:hidden">
          <button
            type="button"
            aria-label="关闭导航抽屉"
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-[rgba(24,24,24,0.2)]"
          />
          <aside className="relative z-10 h-full w-[264px] bg-[#FFFFFF] shadow-[0_4px_16px_rgba(24,24,24,0.06)]">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main pure-white canvas */}
      <div className="flex min-w-0 flex-1 flex-col bg-[#FFFFFF]">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-[rgba(24,24,24,0.08)] bg-[#FFFFFF] px-4 md:px-6 xl:px-8">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="打开侧栏"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] text-[#181818] hover:bg-[#F5F5F7] xl:hidden"
            >
              <Icon icon={Menu} />
            </button>

            {headerTitle ? (
              <h1 className="truncate text-[18px] font-semibold tracking-[-0.015em] text-[#181818]">
                {headerTitle}
              </h1>
            ) : (
              <label className="flex h-10 w-full max-w-[360px] items-center gap-2 rounded-[8px] bg-[#F5F5F7] px-3 text-[14px] text-[#6A6A6A]">
                <Icon icon={Search} className="text-[#6A6A6A]" />
                <input
                  type="search"
                  placeholder="搜索标题、备注或图内文字"
                  aria-label="搜索私库"
                  className="min-w-0 flex-1 bg-transparent text-[#181818] placeholder:text-[#6A6A6A] focus:outline-none"
                />
                <kbd className="hidden rounded-[4px] bg-[#FFFFFF] px-2 py-1 font-mono text-[12px] leading-none text-[#6A6A6A] sm:inline-block">
                  ⌘K
                </kbd>
              </label>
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

              <button
                type="button"
                aria-label="筛选"
                className="inline-flex h-10 w-10 items-center justify-center rounded-[8px] text-[#181818] hover:bg-[#F5F5F7]"
              >
                <Icon icon={SlidersHorizontal} />
              </button>
            </div>
          )}
        </header>

        <main className="flex-1 px-4 py-6 pb-24 md:px-6 md:pb-8 xl:px-8">{children}</main>
      </div>

      {/* Mobile bottom floating pure-white pill bar (< 768px) */}
      <nav
        aria-label="移动端私库导航"
        className="fixed bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[rgba(24,24,24,0.08)] bg-[#FFFFFF] px-3 py-2 shadow-[0_4px_16px_rgba(24,24,24,0.06)] md:hidden"
      >
        <Link
          to="/library"
          className={`rounded-full px-4 py-1 text-[14px] font-medium leading-6 ${
            location.pathname === '/library' ? 'text-[#1D4ED8]' : 'text-[#6A6A6A]'
          }`}
        >
          图库
        </Link>
        <Link
          to="/library/settings"
          className={`rounded-full px-4 py-1 text-[14px] font-medium leading-6 ${
            location.pathname === '/library/settings' ? 'text-[#1D4ED8]' : 'text-[#6A6A6A]'
          }`}
        >
          设置
        </Link>
        <button
          type="button"
          aria-label="上传图片"
          className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#1D4ED8] text-[#FFFFFF]"
        >
          <Icon icon={Plus} />
        </button>
      </nav>
    </div>
  );
}
