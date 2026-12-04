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
import { ClickAway } from './ClickAway';
import { Icon } from './Icon';

export interface LibraryFilterState {
  readonly mediaType?: MediaType;
  readonly collectionSlug?: string;
  readonly tag?: string;
}

export type LibraryVisibilityFilter = 'all' | 'private' | 'public';

export interface LibraryVisibilityChoice {
  readonly value: LibraryVisibilityFilter;
  readonly onChange: (next: LibraryVisibilityFilter) => void;
}

export const VISIBILITY_OPTIONS: ReadonlyArray<readonly [LibraryVisibilityFilter, string]> = [
  ['all', '全部'],
  ['private', '私密'],
  ['public', '已公开'],
];

export interface LibraryFilterMenuProps {
  /** Phones have no room for this in the top bar, so there it is part of the menu. */
  readonly visibility?: LibraryVisibilityChoice;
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
      <Icon icon={ChevronLeft} className="text-current max-md:hidden" />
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
  visibility,
  filter,
  collections,
  tags,
  onChange,
}: LibraryFilterMenuProps) {
  const reducedMotion = useReducedMotionFlag();
  const panelTransition = createPanelTransition(reducedMotion);

  const [open, setOpen] = useState(false);
  const [activeSubmenu, setActiveSubmenu] = useState<SubmenuKey | null>(null);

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

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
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
    <div className="relative">
      {open && <ClickAway onClick={() => closeMenu(false)} />}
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
        className={`relative z-40 inline-flex h-11 w-11 items-center md:h-10 md:w-10 justify-center rounded-control transition-colors duration-150 ${
          open || hasActiveFilter
            ? 'bg-fill text-accent'
            : 'text-ink hover:bg-mist'
        }`}
      >
        <Icon icon={SlidersHorizontal} />
        {(hasActiveFilter || (visibility && visibility.value !== 'all')) && (
          <span
            aria-hidden="true"
            className={`absolute top-2 right-2 h-2 w-2 rounded-full bg-accent ${hasActiveFilter ? '' : 'md:hidden'}`}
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
            className="absolute top-12 right-0 z-40 w-[232px] rounded-menu bg-surface p-2 shadow-float"
          >
            {visibility && (
              <div className="space-y-1 md:hidden">
                {VISIBILITY_OPTIONS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="menuitemradio"
                    aria-checked={visibility.value === key}
                    onClick={() => {
                      visibility.onChange(key);
                      closeMenu(true);
                    }}
                    data-testid={`filter-visibility-${key}`}
                    className={`flex h-9 w-full items-center justify-between rounded-control px-3 text-[14px] ${
                      visibility.value === key ? 'bg-fill font-medium text-accent' : 'text-ink'
                    }`}
                  >
                    <span>{label}</span>
                    {visibility.value === key && <Icon icon={Check} className="text-accent" />}
                  </button>
                ))}
                <div className="!my-2 h-px bg-separator" />
              </div>
            )}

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
                    className={`flex h-9 w-full items-center justify-between rounded-control px-3 text-[14px] transition-colors duration-150 ${
                      selected
                        ? 'bg-fill font-medium text-accent'
                        : 'text-ink hover:bg-mist'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {selected && <Icon icon={Check} className="text-accent" />}
                  </motion.button>
                );
              })}
            </div>

            <div className="my-2 h-px bg-separator" />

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
                className={`flex h-9 w-full items-center justify-between rounded-control px-3 text-[14px] transition-colors duration-150 ${
                  activeSubmenu === 'collections' || filter.collectionSlug
                    ? 'bg-fill font-medium text-accent'
                    : 'text-ink hover:bg-mist'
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
                className={`flex h-9 w-full items-center justify-between rounded-control px-3 text-[14px] transition-colors duration-150 ${
                  activeSubmenu === 'tags' || filter.tag
                    ? 'bg-fill font-medium text-accent'
                    : 'text-ink hover:bg-mist'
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
                <div className="my-2 h-px bg-separator" />
                <motion.button
                  type="button"
                  role="menuitem"
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={createStaggerItemTransition(5, reducedMotion)}
                  data-testid="filter-clear-all"
                  onClick={() => applyFilter({})}
                  className="flex h-9 w-full items-center rounded-control px-3 text-[14px] text-ink-tertiary hover:bg-mist hover:text-ink"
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
                  className="mt-2 max-h-[280px] overflow-y-auto overscroll-contain rounded-menu bg-surface p-2 shadow-float md:absolute md:top-0 md:right-[calc(100%+8px)] md:mt-0 md:w-[224px]"
                >
                  {activeSubmenu === 'collections' ? (
                    <div className="space-y-1">
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={!filter.collectionSlug}
                        onClick={() => applyFilter({ ...filter, collectionSlug: undefined })}
                        className={`flex h-9 w-full items-center justify-between rounded-control px-3 text-[14px] ${
                          !filter.collectionSlug
                            ? 'bg-fill font-medium text-accent'
                            : 'text-ink hover:bg-mist'
                        }`}
                      >
                        <span>全部合集</span>
                        {!filter.collectionSlug && <Icon icon={Check} className="text-accent" />}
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
                            className={`flex h-9 w-full items-center justify-between gap-2 rounded-control px-3 text-[14px] ${
                              selected
                                ? 'bg-fill font-medium text-accent'
                                : 'text-ink hover:bg-mist'
                            }`}
                          >
                            <span className="truncate">{col.name}</span>
                            <span className="tabular-nums text-[12px] text-ink-tertiary">
                              {col.mediaCount}
                            </span>
                          </motion.button>
                        );
                      })}
                      {collections.length === 0 && (
                        <div className="px-3 py-2 text-[14px] text-ink-tertiary">暂无合集</div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={!filter.tag}
                        onClick={() => applyFilter({ ...filter, tag: undefined })}
                        className={`flex h-9 w-full items-center justify-between rounded-control px-3 text-[14px] ${
                          !filter.tag
                            ? 'bg-fill font-medium text-accent'
                            : 'text-ink hover:bg-mist'
                        }`}
                      >
                        <span>全部标签</span>
                        {!filter.tag && <Icon icon={Check} className="text-accent" />}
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
                            className={`flex h-9 w-full items-center justify-between gap-2 rounded-control px-3 text-[14px] ${
                              selected
                                ? 'bg-fill font-medium text-accent'
                                : 'text-ink hover:bg-mist'
                            }`}
                          >
                            <span className="truncate">#{tag.name}</span>
                            <span className="tabular-nums text-[12px] text-ink-tertiary">
                              {tag.mediaCount}
                            </span>
                          </motion.button>
                        );
                      })}
                      {tags.length === 0 && (
                        <div className="px-3 py-2 text-[14px] text-ink-tertiary">暂无标签</div>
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
