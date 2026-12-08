import type { AdminCollectionDTO, MediaType, TagSummary } from '@shizuku/shared';
import { SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';

import { PHONE_QUERY, useMedia } from '../lib/use-media';
import { Icon } from './Icon';
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSubTrigger,
  MenuTrigger,
  Submenu,
} from './ui/menu';
import { Segmented } from './ui/segmented';
import { Sheet } from './ui/sheet';
import { Tip } from './ui/tooltip';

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
  /** Phones have no room for this in the top bar, so there it is part of the sheet. */
  readonly visibility?: LibraryVisibilityChoice;
  readonly filter: LibraryFilterState;
  readonly collections: readonly AdminCollectionDTO[];
  readonly tags: readonly TagSummary[];
  readonly onChange: (next: LibraryFilterState) => void;
  /** Atomic clear that resets visibility and all filter fields in one URL update. */
  readonly onClearAll?: () => void;
  /** True inside a collection page where collection scope is already fixed. */
  readonly hideCollections?: boolean;
}

export function hasActiveLibraryFilter(
  filter: LibraryFilterState,
  visibility?: Pick<LibraryVisibilityChoice, 'value'>,
  includeVisibility = false,
): boolean {
  return Boolean(
    filter.mediaType ||
      filter.collectionSlug ||
      filter.tag ||
      (includeVisibility && visibility && visibility.value !== 'all'),
  );
}

export function clearAllLibraryFilters(options: {
  readonly onChange: (next: LibraryFilterState) => void;
  readonly visibility?: LibraryVisibilityChoice;
  readonly onClearAll?: () => void;
}): void {
  if (options.onClearAll) {
    options.onClearAll();
    return;
  }
  options.visibility?.onChange('all');
  options.onChange({});
}

type MediaTypeKey = 'all' | MediaType;

const MEDIA_TYPES: ReadonlyArray<readonly [MediaTypeKey, string, string]> = [
  ['all', '全部类型', '全部'],
  ['image', '仅静图', '静图'],
  ['gif', '仅 GIF', 'GIF'],
];

const ALL = '__all__';

/** Desktop: a menu with cascading lists. Phones: one bottom sheet with everything in reach. */
export function LibraryFilterMenu(props: LibraryFilterMenuProps) {
  const phone = useMedia(PHONE_QUERY);
  const [open, setOpen] = useState(false);
  const { filter, visibility } = props;
  const active = hasActiveLibraryFilter(filter, visibility, phone);

  const trigger = (
    <button
      type="button"
      aria-label="筛选"
      data-testid="library-filter-trigger"
      data-active={active || undefined}
      className="sz-icon-btn sz-filter-trigger"
      onClick={phone ? () => setOpen(true) : undefined}
    >
      <Icon icon={SlidersHorizontal} />
      {active && <span aria-hidden="true" className="sz-dot" />}
    </button>
  );

  if (phone) {
    return (
      <>
        {trigger}
        <FilterSheet {...props} open={open} onOpenChange={setOpen} />
      </>
    );
  }

  return (
    <Menu open={open} onOpenChange={setOpen}>
      <Tip label="筛选">
        <MenuTrigger render={trigger} />
      </Tip>
      <FilterMenuContent {...props} close={() => setOpen(false)} />
    </Menu>
  );
}

function FilterMenuContent({
  filter,
  collections,
  tags,
  onChange,
  onClearAll,
  hideCollections = false,
  close,
}: LibraryFilterMenuProps & { readonly close: () => void }) {
  const apply = (next: LibraryFilterState) => {
    onChange(next);
    close();
  };
  const collectionName = collections.find((c) => c.slug === filter.collectionSlug)?.name;
  const active = hasActiveLibraryFilter(filter, undefined, false);

  return (
    <MenuContent aria-label="图库筛选" data-testid="library-filter-menu" className="w-[248px]">
      <MenuLabel>类型</MenuLabel>
      <MenuRadioGroup value={filter.mediaType ?? 'all'}>
        {MEDIA_TYPES.map(([key, label]) => (
          <MenuRadioItem
            key={key}
            value={key}
            closeOnClick
            data-testid={`filter-media-type-${key}`}
            onClick={() => apply({ ...filter, mediaType: key === 'all' ? undefined : key })}
          >
            {label}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>

      <MenuSeparator />

      {!hideCollections && (
        <Submenu>
          <MenuSubTrigger
            data-testid="filter-parent-collections"
            data-active={Boolean(filter.collectionSlug)}
          >
            {filter.collectionSlug ? `合集：${collectionName ?? filter.collectionSlug}` : '按合集'}
          </MenuSubTrigger>
          <MenuContent
            side="left"
            align="start"
            sideOffset={6}
            alignOffset={-6}
            aria-label="按合集筛选"
            data-testid="library-filter-submenu-collections"
            className="w-[240px]"
          >
            <MenuRadioGroup value={filter.collectionSlug ?? ALL}>
              <MenuRadioItem
                value={ALL}
                closeOnClick
                onClick={() => apply({ ...filter, collectionSlug: undefined })}
              >
                全部合集
              </MenuRadioItem>
              {collections.map((col) => (
                <MenuRadioItem
                  key={col.id}
                  value={col.slug}
                  closeOnClick
                  meta={col.mediaCount}
                  data-testid={`filter-collection-opt-${col.slug}`}
                  onClick={() => apply({ ...filter, collectionSlug: col.slug })}
                >
                  {col.name}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
            {collections.length === 0 && <MenuLabel>还没有合集</MenuLabel>}
          </MenuContent>
        </Submenu>
      )}

      <Submenu>
        <MenuSubTrigger data-testid="filter-parent-tags" data-active={Boolean(filter.tag)}>
          {filter.tag ? `标签：#${filter.tag}` : '按标签'}
        </MenuSubTrigger>
        <MenuContent
          side="left"
          align="start"
          sideOffset={6}
          alignOffset={-6}
          aria-label="按标签筛选"
          data-testid="library-filter-submenu-tags"
          className="w-[240px]"
        >
          <MenuRadioGroup value={filter.tag ?? ALL}>
            <MenuRadioItem
              value={ALL}
              closeOnClick
              onClick={() => apply({ ...filter, tag: undefined })}
            >
              全部标签
            </MenuRadioItem>
            {tags.map((tag) => (
              <MenuRadioItem
                key={tag.id}
                value={tag.name}
                closeOnClick
                meta={tag.mediaCount}
                data-testid={`filter-tag-opt-${tag.name}`}
                onClick={() => apply({ ...filter, tag: tag.name })}
              >
                #{tag.name}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
          {tags.length === 0 && <MenuLabel>还没有标签</MenuLabel>}
        </MenuContent>
      </Submenu>

      {active && (
        <>
          <MenuSeparator />
          <MenuItem
            data-testid="filter-clear-all"
            onClick={() => {
              if (onClearAll) {
                onClearAll();
                close();
              } else {
                apply({});
              }
            }}
          >
            <span className="sz-menu-label">清除筛选</span>
          </MenuItem>
        </>
      )}
    </MenuContent>
  );
}

/** Everything at once, applied as it is touched; the wall behind updates while the sheet is up. */
function FilterSheet({
  visibility,
  filter,
  collections,
  tags,
  onChange,
  onClearAll,
  hideCollections = false,
  open,
  onOpenChange,
}: LibraryFilterMenuProps & {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const active = hasActiveLibraryFilter(filter, visibility, true);

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="筛选" showTitle testId="library-filter-menu">
      <div className="sz-sheet-section">
        {visibility && <h3 className="sz-sheet-heading">可见范围</h3>}
        {visibility && (
          <Segmented
            label="可见范围"
            value={visibility.value}
            onChange={visibility.onChange}
            className="sz-seg-fill"
            options={VISIBILITY_OPTIONS.map(([key, label]) => ({
              value: key,
              label,
              testId: `filter-visibility-${key}`,
            }))}
          />
        )}
        <h3 className="sz-sheet-heading">类型</h3>
        <Segmented
          label="类型"
          value={filter.mediaType ?? 'all'}
          onChange={(key) => onChange({ ...filter, mediaType: key === 'all' ? undefined : key })}
          className="sz-seg-fill"
          options={MEDIA_TYPES.map(([key, , short]) => ({
            value: key,
            label: short,
            testId: `filter-media-type-${key}`,
          }))}
        />
      </div>

      {!hideCollections && (
        <>
          <h3 className="sz-sheet-heading">合集</h3>
          <div className="sz-choice-chips" role="group" aria-label="按合集筛选">
            <ChoiceChip
              on={!filter.collectionSlug}
              onClick={() => onChange({ ...filter, collectionSlug: undefined })}
            >
              全部
            </ChoiceChip>
            {collections.map((col) => (
              <ChoiceChip
                key={col.id}
                on={filter.collectionSlug === col.slug}
                testId={`filter-collection-opt-${col.slug}`}
                onClick={() => onChange({ ...filter, collectionSlug: col.slug })}
              >
                {col.name}
                <i className="tabular-nums">{col.mediaCount}</i>
              </ChoiceChip>
            ))}
          </div>
        </>
      )}

      {tags.length > 0 && (
        <>
          <h3 className="sz-sheet-heading">标签</h3>
          <div className="sz-choice-chips" role="group" aria-label="按标签筛选">
            <ChoiceChip on={!filter.tag} onClick={() => onChange({ ...filter, tag: undefined })}>
              全部
            </ChoiceChip>
            {tags.map((tag) => (
              <ChoiceChip
                key={tag.id}
                on={filter.tag === tag.name}
                testId={`filter-tag-opt-${tag.name}`}
                onClick={() => onChange({ ...filter, tag: tag.name })}
              >
                #{tag.name}
                <i className="tabular-nums">{tag.mediaCount}</i>
              </ChoiceChip>
            ))}
          </div>
        </>
      )}

      <div className="sz-sheet-foot">
        {active && (
          <button
            type="button"
            className="sz-btn"
            data-testid="filter-clear-all"
            onClick={() => clearAllLibraryFilters({ onChange, visibility, onClearAll })}
          >
            清除筛选
          </button>
        )}
        <button
          type="button"
          className="sz-btn"
          data-tone="primary"
          data-testid="filter-sheet-done"
          onClick={() => onOpenChange(false)}
        >
          完成
        </button>
      </div>
    </Sheet>
  );
}

function ChoiceChip({
  on,
  onClick,
  testId,
  children,
}: {
  readonly on: boolean;
  readonly onClick: () => void;
  readonly testId?: string;
  readonly children: React.ReactNode;
}) {
  return (
    <button type="button" aria-pressed={on} data-testid={testId} onClick={onClick} className="sz-choice">
      {children}
    </button>
  );
}
