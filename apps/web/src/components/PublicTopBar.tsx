import type { PublicCollectionDTO } from '@shizuku/shared';
import { Lock, Search, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';

import { createPillTransition, useReducedMotionFlag } from '../lib/motion';
import { BrandMark } from './BrandMark';
import { Icon } from './Icon';

export interface PublicTopBarProps {
  readonly collections: readonly PublicCollectionDTO[];
  readonly activeSlug: string | null;
  readonly searchQuery?: string;
  readonly onSearchSubmit?: (query: string) => void;
}

export function PublicTopBar({
  collections,
  activeSlug,
  searchQuery = '',
  onSearchSubmit,
}: PublicTopBarProps) {
  const reducedMotion = useReducedMotionFlag();
  const pillTransition = createPillTransition(reducedMotion);
  const [searchOpen, setSearchOpen] = useState(searchQuery.length > 0);
  const [draftQuery, setDraftQuery] = useState(searchQuery);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleOpenSearch = () => {
    setSearchOpen(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const handleCloseSearch = () => {
    setDraftQuery('');
    setSearchOpen(false);
    onSearchSubmit?.('');
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    onSearchSubmit?.(draftQuery.trim());
  };

  const pills = [
    { key: '__all__', label: '全部', to: '/', active: activeSlug === null },
    ...collections.map((col) => ({
      key: col.id,
      label: col.name,
      to: `/c/${encodeURIComponent(col.slug)}`,
      active: activeSlug === col.slug,
    })),
  ];

  return (
    <header
      data-testid="public-topbar"
      className="sticky top-0 z-30 w-full bg-[#FFFFFF] border-b border-[rgba(24,24,24,0.08)]"
    >
      <div className="mx-auto flex h-16 max-w-[1920px] items-center justify-between gap-4 px-4 md:px-6 xl:px-8">
        <div className="flex shrink-0 items-center">
          <BrandMark to="/" />
        </div>

        {/* Center flowing collection pills on tablet/desktop */}
        <nav
          aria-label="公开合集"
          className="hidden min-w-0 flex-1 items-center justify-center md:flex"
        >
          <div className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-full bg-[#F5F5F7] p-1">
            {pills.map((pill) => (
              <Link
                key={pill.key}
                to={pill.to}
                data-testid={`collection-pill-${pill.key}`}
                aria-current={pill.active ? 'page' : undefined}
                className={`relative whitespace-nowrap rounded-full px-4 py-1 text-[14px] leading-6 font-medium transition-colors duration-200 ${
                  pill.active ? 'text-[#FFFFFF]' : 'text-[#6A6A6A] hover:text-[#181818]'
                }`}
              >
                {pill.active && (
                  <motion.span
                    layoutId="public-collection-pill-desktop"
                    transition={pillTransition}
                    className="absolute inset-0 rounded-full bg-[#1D4ED8]"
                  />
                )}
                <span className="relative z-10">{pill.label}</span>
              </Link>
            ))}
          </div>
        </nav>

        {/* Right actions: search icon / expandable search input + private library entry */}
        <div className="flex shrink-0 items-center gap-2">
          {searchOpen ? (
            <form
              onSubmit={handleSubmit}
              className="flex items-center gap-1 rounded-[8px] bg-[#F5F5F7] px-2 py-1"
            >
              <Icon icon={Search} className="text-[#6A6A6A]" />
              <input
                ref={inputRef}
                type="search"
                value={draftQuery}
                onChange={(e) => setDraftQuery(e.target.value)}
                placeholder="搜索公开图墙"
                aria-label="搜索公开图墙"
                className="w-32 bg-transparent text-[14px] text-[#181818] placeholder:text-[#6A6A6A] focus:outline-none sm:w-44"
              />
              <button
                type="button"
                onClick={handleCloseSearch}
                aria-label="关闭搜索"
                className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-[#6A6A6A] hover:bg-[rgba(24,24,24,0.06)] hover:text-[#181818]"
              >
                <Icon icon={X} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={handleOpenSearch}
              data-testid="public-search-trigger"
              aria-label="搜索"
              className="inline-flex h-10 w-10 items-center justify-center rounded-[8px] text-[#181818] hover:bg-[#F5F5F7] hover:text-[#1D4ED8]"
            >
              <Icon icon={Search} />
            </button>
          )}

          <Link
            to="/library"
            data-testid="enter-library-link"
            className="inline-flex h-10 items-center gap-2 rounded-[8px] px-3 text-[14px] font-medium text-[#181818] hover:bg-[rgba(29,78,216,0.08)] hover:text-[#1D4ED8]"
          >
            <Icon icon={Lock} className="text-current" />
            <span>进入私库</span>
          </Link>
        </div>
      </div>

      {/* Mobile flowing collection pills row (prevents 390px horizontal overflow) */}
      {pills.length > 1 && (
        <nav
          aria-label="公开合集"
          className="flex items-center px-4 pb-3 md:hidden"
        >
          <div className="no-scrollbar flex w-full items-center gap-1 overflow-x-auto">
            {pills.map((pill) => (
              <Link
                key={pill.key}
                to={pill.to}
                aria-current={pill.active ? 'page' : undefined}
                className={`relative shrink-0 whitespace-nowrap rounded-full px-4 py-1 text-[14px] leading-6 font-medium transition-colors duration-200 ${
                  pill.active ? 'text-[#FFFFFF]' : 'text-[#6A6A6A]'
                }`}
              >
                {pill.active && (
                  <motion.span
                    layoutId="public-collection-pill-mobile"
                    transition={pillTransition}
                    className="absolute inset-0 rounded-full bg-[#1D4ED8]"
                  />
                )}
                <span className="relative z-10">{pill.label}</span>
              </Link>
            ))}
          </div>
        </nav>
      )}
    </header>
  );
}
