import type { AdminCollectionDTO, MediaType, TagSummary } from '@shizuku/shared';
import { Check, ChevronDown, ChevronLeft, SlidersHorizontal } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  createPanelTransition,
  createStaggerItemTransition,
  useReducedMotionFlag,
} from '../lib/motion';
import {
  isPointerInSafeTriangle,
  SUBMENU_CLOSE_DELAY_MS,
  SUBMENU_OPEN_DELAY_MS,
  type Point2D,
} from '../lib/safe-triangle';
import { Icon } from './Icon';

export interface LibraryFilterState {
  readonly mediaType?: MediaType;
  readonly collectionSlug?: string;
  readonly tag?: string;
}

export interface LibraryFilterMenuProps {
  readonly filter: LibraryFilterState;
  readonly collections: readonly AdminCollectionDTO[];
  readonly tags: readonly TagSummary[];
  readonly onChange: (next: LibraryFilterState) => void;
}

type SubmenuKey = 'collections' | 'tags';

/** Submenu flies out to the left on md+ (trigger hugs the right edge) and unfolds inline below on phones. */
function SubmenuChevron({ expanded }: { readonly expanded: boolean }) {
  return (
    <>
      <Icon icon={ChevronLeft} className="hidden text-current md:inline-flex" />
      <Icon
        icon={ChevronDown}
        className={`text-current transition-transform duration-200 md:hidden ${expanded ? 'rotate-180' : ''}`}
      />
    </>
  );
}

const MEDIA_TYPE_OPTIONS: ReadonlyArray<{
  readonly value: MediaType | undefined;
  readonly label: string;
}> = [
  { value: undefined, label: '全部类型' },
  { value: 'image', label: '仅静图' },
  { value: 'gif', label: '仅 GIF' },
];

export function LibraryFilterMenu({
  filter,
  collections,
  tags,
  onChange,
}: LibraryFilterMenuProps) {
  const reducedMotion = useReducedMotionFlag();
  const panelTransition = createPanelTransition(reducedMotion);

  const [open, setOpen] = useState(false);
  const [activeSubmenu, setActiveSubmenu] = useState<SubmenuKey | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);

  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const submenuAnchorRef = useRef<Point2D | null>(null);
  const activeSubmenuRef = useRef<SubmenuKey | null>(null);
  activeSubmenuRef.current = activeSubmenu;

  const hasActiveFilter = Boolean(filter.mediaType || filter.collectionSlug || filter.tag);

  const clearSubmenuTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const closeMenu = useCallback(
    (restoreFocus: boolean) => {
      clearSubmenuTimers();
      setActiveSubmenu(null);
      setOpen(false);
      if (restoreFocus) {
        requestAnimationFrame(() => {
          triggerRef.current?.focus({ preventScroll: true });
        });
      }
    },
    [clearSubmenuTimers],
  );

  useEffect(() => () => clearSubmenuTimers(), [clearSubmenuTimers]);

  // Outside click & Esc close cleanly without scroll jumps
  useEffect(() => {
    if (!open) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        closeMenu(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [closeMenu, open]);

  const scheduleSubmenuOpen = (key: SubmenuKey, pointer: Point2D) => {
    clearSubmenuTimers();

    // Safe Triangle check: if another submenu is open and pointer is gliding toward it, hold current submenu
    if (
      activeSubmenuRef.current !== null &&
      activeSubmenuRef.current !== key &&
      submenuAnchorRef.current &&
      submenuRef.current
    ) {
      const rect = submenuRef.current.getBoundingClientRect();
      const insideTriangle = isPointerInSafeTriangle(
        pointer,
        submenuAnchorRef.current,
        { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
        'left',
      );
      if (insideTriangle) {
        // Keep current submenu open while cursor moves inside the Safe Triangle;
        // if cursor pauses here, switch after close delay.
        openTimerRef.current = window.setTimeout(() => {
          submenuAnchorRef.current = pointer;
          setActiveSubmenu(key);
        }, SUBMENU_CLOSE_DELAY_MS);
        return;
      }
    }

    if (activeSubmenuRef.current === key) {
      submenuAnchorRef.current = pointer;
      return;
    }

    openTimerRef.current = window.setTimeout(() => {
      submenuAnchorRef.current = pointer;
      setActiveSubmenu(key);
    }, SUBMENU_OPEN_DELAY_MS);
  };

  const handleParentMouseMove = (key: SubmenuKey, event: React.MouseEvent<HTMLButtonElement>) => {
    const pointer: Point2D = { x: event.clientX, y: event.clientY };
    if (activeSubmenuRef.current === key) {
      submenuAnchorRef.current = pointer;
      return;
    }
    if (
      activeSubmenuRef.current !== null &&
      submenuAnchorRef.current &&
      submenuRef.current
    ) {
      const rect = submenuRef.current.getBoundingClientRect();
      const insideTriangle = isPointerInSafeTriangle(
        pointer,
        submenuAnchorRef.current,
        { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
        'left',
      );
      if (!insideTriangle) {
        clearSubmenuTimers();
        openTimerRef.current = window.setTimeout(() => {
          submenuAnchorRef.current = pointer;
          setActiveSubmenu(key);
        }, SUBMENU_OPEN_DELAY_MS);
      }
    }
  };

  const scheduleSubmenuClose = (pointer?: Point2D) => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }

    if (pointer && submenuAnchorRef.current && submenuRef.current) {
      const rect = submenuRef.current.getBoundingClientRect();
      if (
        isPointerInSafeTriangle(
          pointer,
          submenuAnchorRef.current,
          { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
          'left',
        )
      ) {
        closeTimerRef.current = window.setTimeout(() => {
          setActiveSubmenu(null);
        }, SUBMENU_CLOSE_DELAY_MS);
        return;
      }
    }

    closeTimerRef.current = window.setTimeout(() => {
      setActiveSubmenu(null);
    }, SUBMENU_CLOSE_DELAY_MS);
  };

  const applyFilter = (next: LibraryFilterState) => {
    onChange(next);
    closeMenu(true);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (open) {
            closeMenu(false);
          } else {
            setOpen(true);
          }
        }}
        aria-label="筛选"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="library-filter-trigger"
        className={`relative inline-flex h-10 w-10 items-center justify-center rounded-[8px] transition-colors duration-150 ${
          open || hasActiveFilter
            ? 'bg-[rgba(29,78,216,0.08)] text-[#1D4ED8]'
            : 'text-[#181818] hover:bg-[#F5F5F7]'
        }`}
      >
        <Icon icon={SlidersHorizontal} />
        {hasActiveFilter && (
          <span
            aria-hidden="true"
            className="absolute top-2 right-2 h-2 w-2 rounded-full bg-[#1D4ED8]"
          />
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            aria-label="图库筛选"
            data-testid="library-filter-menu"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
            transition={panelTransition}
            style={{ transformOrigin: 'top right' }}
            className="absolute top-12 right-0 z-40 w-[232px] rounded-[16px] bg-[#FFFFFF] p-2 ring-1 ring-[rgba(24,24,24,0.08)] shadow-[0_4px_16px_rgba(24,24,24,0.06)]"
          >
            {/* Media type items with 25ms stagger */}
            <div className="space-y-1">
              {MEDIA_TYPE_OPTIONS.map((opt, idx) => {
                const selected = filter.mediaType === opt.value;
                return (
                  <motion.button
                    key={opt.label}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={createStaggerItemTransition(idx, reducedMotion)}
                    onMouseEnter={(event) =>
                      scheduleSubmenuClose({ x: event.clientX, y: event.clientY })
                    }
                    onClick={() => applyFilter({ ...filter, mediaType: opt.value })}
                    data-testid={`filter-media-type-${opt.value ?? 'all'}`}
                    className={`flex h-9 w-full items-center justify-between rounded-[8px] px-3 text-[14px] transition-colors duration-150 ${
                      selected
                        ? 'bg-[rgba(29,78,216,0.08)] font-medium text-[#1D4ED8]'
                        : 'text-[#181818] hover:bg-[#F5F5F7]'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {selected && <Icon icon={Check} className="text-[#1D4ED8]" />}
                  </motion.button>
                );
              })}
            </div>

            <div className="my-2 h-px bg-[rgba(24,24,24,0.08)]" />

            {/* Cascading parent items: By Collection & By Tag */}
            <div className="space-y-1">
              <motion.button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={activeSubmenu === 'collections'}
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={createStaggerItemTransition(3, reducedMotion)}
                data-testid="filter-parent-collections"
                onMouseEnter={(event) =>
                  scheduleSubmenuOpen('collections', { x: event.clientX, y: event.clientY })
                }
                onMouseMove={(event) => handleParentMouseMove('collections', event)}
                onClick={() =>
                  setActiveSubmenu((prev) => (prev === 'collections' ? null : 'collections'))
                }
                className={`flex h-9 w-full items-center justify-between rounded-[8px] px-3 text-[14px] transition-colors duration-150 ${
                  activeSubmenu === 'collections' || filter.collectionSlug
                    ? 'bg-[rgba(29,78,216,0.08)] font-medium text-[#1D4ED8]'
                    : 'text-[#181818] hover:bg-[#F5F5F7]'
                }`}
              >
                <span className="truncate">
                  {filter.collectionSlug
                    ? `合集：${collections.find((c) => c.slug === filter.collectionSlug)?.name ?? filter.collectionSlug}`
                    : '按合集'}
                </span>
                <SubmenuChevron expanded={activeSubmenu === 'collections'} />
              </motion.button>

              <motion.button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={activeSubmenu === 'tags'}
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={createStaggerItemTransition(4, reducedMotion)}
                data-testid="filter-parent-tags"
                onMouseEnter={(event) =>
                  scheduleSubmenuOpen('tags', { x: event.clientX, y: event.clientY })
                }
                onMouseMove={(event) => handleParentMouseMove('tags', event)}
                onClick={() => setActiveSubmenu((prev) => (prev === 'tags' ? null : 'tags'))}
                className={`flex h-9 w-full items-center justify-between rounded-[8px] px-3 text-[14px] transition-colors duration-150 ${
                  activeSubmenu === 'tags' || filter.tag
                    ? 'bg-[rgba(29,78,216,0.08)] font-medium text-[#1D4ED8]'
                    : 'text-[#181818] hover:bg-[#F5F5F7]'
                }`}
              >
                <span className="truncate">
                  {filter.tag ? `标签：#${filter.tag}` : '按标签'}
                </span>
                <SubmenuChevron expanded={activeSubmenu === 'tags'} />
              </motion.button>
            </div>

            {hasActiveFilter && (
              <>
                <div className="my-2 h-px bg-[rgba(24,24,24,0.08)]" />
                <motion.button
                  type="button"
                  role="menuitem"
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={createStaggerItemTransition(5, reducedMotion)}
                  data-testid="filter-clear-all"
                  onClick={() => applyFilter({})}
                  className="flex h-9 w-full items-center rounded-[8px] px-3 text-[14px] text-[#6A6A6A] hover:bg-[#F5F5F7] hover:text-[#181818]"
                >
                  清除筛选
                </motion.button>
              </>
            )}

            {/* Cascading submenu (expands left on desktop, below/inline on narrow mobile) */}
            <AnimatePresence>
              {activeSubmenu && (
                <motion.div
                  ref={submenuRef}
                  key={activeSubmenu}
                  role="menu"
                  aria-label={activeSubmenu === 'collections' ? '按合集筛选' : '按标签筛选'}
                  data-testid={`library-filter-submenu-${activeSubmenu}`}
                  onMouseEnter={clearSubmenuTimers}
                  onMouseLeave={(event) =>
                    scheduleSubmenuClose({ x: event.clientX, y: event.clientY })
                  }
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 6, scale: 0.98 }}
                  animate={{ opacity: 1, x: 0, scale: 1 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 6, scale: 0.98 }}
                  transition={panelTransition}
                  style={{ transformOrigin: 'top right' }}
                  className="mt-2 max-h-[280px] overflow-y-auto overscroll-contain rounded-[16px] bg-[#FFFFFF] p-2 ring-1 ring-[rgba(24,24,24,0.08)] shadow-[0_4px_16px_rgba(24,24,24,0.06)] md:absolute md:top-0 md:right-[calc(100%+8px)] md:mt-0 md:w-[224px]"
                >
                  {activeSubmenu === 'collections' ? (
                    <div className="space-y-1">
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={!filter.collectionSlug}
                        onClick={() => applyFilter({ ...filter, collectionSlug: undefined })}
                        className={`flex h-9 w-full items-center justify-between rounded-[8px] px-3 text-[14px] ${
                          !filter.collectionSlug
                            ? 'bg-[rgba(29,78,216,0.08)] font-medium text-[#1D4ED8]'
                            : 'text-[#181818] hover:bg-[#F5F5F7]'
                        }`}
                      >
                        <span>全部合集</span>
                        {!filter.collectionSlug && <Icon icon={Check} className="text-[#1D4ED8]" />}
                      </button>
                      {collections.map((col, idx) => {
                        const selected = filter.collectionSlug === col.slug;
                        return (
                          <motion.button
                            key={col.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={selected}
                            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -3 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={createStaggerItemTransition(Math.min(idx + 1, 8), reducedMotion)}
                            data-testid={`filter-collection-opt-${col.slug}`}
                            onClick={() => applyFilter({ ...filter, collectionSlug: col.slug })}
                            className={`flex h-9 w-full items-center justify-between gap-2 rounded-[8px] px-3 text-[14px] ${
                              selected
                                ? 'bg-[rgba(29,78,216,0.08)] font-medium text-[#1D4ED8]'
                                : 'text-[#181818] hover:bg-[#F5F5F7]'
                            }`}
                          >
                            <span className="truncate">{col.name}</span>
                            <span className="tabular-nums text-[12px] text-[#6A6A6A]">
                              {col.mediaCount}
                            </span>
                          </motion.button>
                        );
                      })}
                      {collections.length === 0 && (
                        <div className="px-3 py-2 text-[14px] text-[#6A6A6A]">暂无合集</div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={!filter.tag}
                        onClick={() => applyFilter({ ...filter, tag: undefined })}
                        className={`flex h-9 w-full items-center justify-between rounded-[8px] px-3 text-[14px] ${
                          !filter.tag
                            ? 'bg-[rgba(29,78,216,0.08)] font-medium text-[#1D4ED8]'
                            : 'text-[#181818] hover:bg-[#F5F5F7]'
                        }`}
                      >
                        <span>全部标签</span>
                        {!filter.tag && <Icon icon={Check} className="text-[#1D4ED8]" />}
                      </button>
                      {tags.map((tag, idx) => {
                        const selected = filter.tag === tag.name;
                        return (
                          <motion.button
                            key={tag.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={selected}
                            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -3 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={createStaggerItemTransition(Math.min(idx + 1, 8), reducedMotion)}
                            data-testid={`filter-tag-opt-${tag.name}`}
                            onClick={() => applyFilter({ ...filter, tag: tag.name })}
                            className={`flex h-9 w-full items-center justify-between gap-2 rounded-[8px] px-3 text-[14px] ${
                              selected
                                ? 'bg-[rgba(29,78,216,0.08)] font-medium text-[#1D4ED8]'
                                : 'text-[#181818] hover:bg-[#F5F5F7]'
                            }`}
                          >
                            <span className="truncate">#{tag.name}</span>
                            <span className="tabular-nums text-[12px] text-[#6A6A6A]">
                              {tag.mediaCount}
                            </span>
                          </motion.button>
                        );
                      })}
                      {tags.length === 0 && (
                        <div className="px-3 py-2 text-[14px] text-[#6A6A6A]">暂无标签</div>
                      )}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
