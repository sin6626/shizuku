import type { PublicCollectionDTO } from '@shizuku/shared';
import { Lock, Search, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';

import { createPanelTransition, createPillTransition, useReducedMotionFlag } from '../lib/motion';
import {
  formatPublicSearchInput,
  parsePublicSearchInput,
  type ParsedPublicSearch,
} from '../lib/search';
import { BrandMark } from './BrandMark';
import { Icon } from './Icon';

export interface PublicTopBarProps {
  readonly collections: readonly PublicCollectionDTO[];
  readonly activeSlug: string | null;
  readonly searchQuery?: string;
  readonly searchTag?: string;
  readonly onSearchSubmit?: (parsed: ParsedPublicSearch) => void;
}

export function PublicTopBar({
  collections,
  activeSlug,
  searchQuery = '',
  searchTag = '',
  onSearchSubmit,
}: PublicTopBarProps) {
  const reducedMotion = useReducedMotionFlag();
  const pillTransition = createPillTransition(reducedMotion);
  const panelTransition = createPanelTransition(reducedMotion);
  const formattedFromUrl = formatPublicSearchInput({ q: searchQuery, tag: searchTag });

  const [searchOpen, setSearchOpen] = useState(formattedFromUrl.length > 0);
  const [draftInput, setDraftInput] = useState(formattedFromUrl);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setDraftInput(formattedFromUrl);
    if (formattedFromUrl.length > 0) {
      setSearchOpen(true);
    }
  }, [formattedFromUrl]);

  const handleOpenSearch = () => {
    setSearchOpen(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const handleClearAndClose = () => {
    setDraftInput('');
    setSearchOpen(false);
    if (searchQuery.length > 0 || searchTag.length > 0) {
      onSearchSubmit?.({});
    }
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    onSearchSubmit?.(parsePublicSearchInput(draftInput));
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      handleClearAndClose();
    }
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
      className="sticky top-0 z-30 w-full border-b border-[rgba(24,24,24,0.08)] bg-[#FFFFFF]"
    >
      {/* xl: 1fr | auto | 1fr grid keeps the pills dead-centre while the search field expands */}
      <div className="mx-auto flex h-16 max-w-[1920px] items-center justify-between gap-3 px-4 md:gap-4 md:px-6 xl:grid xl:grid-cols-[1fr_auto_1fr] xl:px-8">
        <div className="flex shrink-0 items-center">
          <BrandMark to="/" compactOnMobile={searchOpen} />
        </div>

        {/* Center flowing Cobalt Blue collection pills on tablet/desktop */}
        <nav
          aria-label="公开合集"
          className="hidden min-w-0 flex-1 items-center justify-center md:flex xl:max-w-[50vw]"
        >
          <div className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-full bg-[#F5F5F7] p-1">
            {pills.map((pill) => (
              <Link
                key={pill.key}
                to={pill.to}
                data-testid={`collection-pill-${pill.key}`}
                aria-current={pill.active ? 'page' : undefined}
                className={`relative whitespace-nowrap rounded-full px-4 py-1 text-[14px] font-medium leading-6 transition-colors duration-200 ${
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

        {/* Right actions: in-place expanding search (q / #tag) + private library entry */}
        <div
          className={`relative flex min-w-0 items-center justify-end gap-2 xl:justify-self-end ${
            searchOpen ? 'flex-1 md:flex-none' : 'shrink-0'
          }`}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            {searchOpen ? (
              <motion.form
                key="search-form"
                onSubmit={handleSubmit}
                data-testid="public-search-form"
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 12 }}
                transition={panelTransition}
                className="flex h-10 min-w-0 flex-1 items-center gap-1 rounded-[8px] bg-[#F5F5F7] pr-1 pl-2 md:flex-none"
              >
                <Icon icon={Search} className="text-[#6A6A6A]" />
                <input
                  ref={inputRef}
                  type="search"
                  value={draftInput}
                  onChange={(e) => setDraftInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  data-testid="public-search-input"
                  placeholder="搜索关键词或 #标签"
                  aria-label="搜索公开图墙"
                  className="min-w-0 flex-1 bg-transparent text-[14px] text-[#181818] placeholder:text-[#6A6A6A] focus:outline-none md:w-40 md:flex-none xl:w-56"
                />
                <button
                  type="button"
                  onClick={handleClearAndClose}
                  data-testid="public-search-clear"
                  aria-label="清除并关闭搜索"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#6A6A6A] hover:bg-[rgba(24,24,24,0.06)] hover:text-[#181818]"
                >
                  <Icon icon={X} />
                </button>
              </motion.form>
            ) : (
              <motion.button
                key="search-trigger"
                ref={triggerRef}
                type="button"
                onClick={handleOpenSearch}
                data-testid="public-search-trigger"
                aria-label="搜索"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={panelTransition}
                className="inline-flex h-10 w-10 items-center justify-center rounded-[8px] text-[#181818] hover:bg-[#F5F5F7] hover:text-[#1D4ED8]"
              >
                <Icon icon={Search} />
              </motion.button>
            )}
          </AnimatePresence>

          <Link
            to="/library"
            data-testid="enter-library-link"
            aria-label="进入私库"
            className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-[8px] text-[14px] font-medium text-[#181818] hover:bg-[rgba(29,78,216,0.08)] hover:text-[#1D4ED8] ${
              searchOpen ? 'w-10 justify-center xl:w-auto xl:px-3' : 'px-2 sm:px-3'
            }`}
          >
            <Icon icon={Lock} className="text-current" />
            <span className={searchOpen ? 'hidden xl:inline' : 'inline'}>进入私库</span>
          </Link>
        </div>
      </div>

      {/* Mobile flowing collection pills row (zero 390px horizontal overflow) */}
      {pills.length > 1 && (
        <nav aria-label="公开合集" className="flex items-center px-4 pb-3 md:hidden">
          <div className="no-scrollbar flex w-full items-center gap-1 overflow-x-auto">
            {pills.map((pill) => (
              <Link
                key={pill.key}
                to={pill.to}
                data-testid={`collection-pill-mobile-${pill.key}`}
                aria-current={pill.active ? 'page' : undefined}
                className={`relative shrink-0 whitespace-nowrap rounded-full px-4 py-1 text-[14px] font-medium leading-6 transition-colors duration-200 ${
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
