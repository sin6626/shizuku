import type { AdminCollectionDTO, AdminMediaDTO } from '@shizuku/shared';
import { useMemo } from 'react';

import { shownByCollections } from '../lib/admin-helpers';
import { computeRows } from '../lib/gallery-layout';
import { computeDayLayout, type DayHeading } from '../lib/library-layout';
import { findSearchHit } from '../lib/search-hit';
import { LibraryTile, type LibraryTileActions } from './LibraryTile';
import { PositionedGrid, useContentWidth } from './PositionedGrid';

const GAP = 4;
const CAPTION_HEIGHT = 80;
const SEARCH_ROW_HEIGHT = 230;
const PHONE_MAX_WIDTH = 700;
/** Phones have no size slider. With two or three pictures in a row, full rows need more room to give. */
const PHONE_ROWS = { gap: GAP, rowHeight: 130, stretch: 0.25 } as const;
const NO_HEADINGS: readonly DayHeading[] = [];

export interface LibraryGridProps extends LibraryTileActions {
  readonly items: readonly AdminMediaDTO[];
  /** Every collection: a private picture in a public one is seen by visitors, and its tile says so. */
  readonly collections: readonly AdminCollectionDTO[];
  /** `days` groups by arrival, `flat` is one run of pictures, `search` adds the words that matched. */
  readonly arrangement: 'days' | 'flat' | 'search';
  readonly query?: string;
  readonly rowHeight: number;
  readonly hasMore?: boolean;
  readonly selectedIds: ReadonlySet<string>;
  /** Explicit selection mode toggle so users can enter multi-select before picking the first tile. */
  readonly picking?: boolean;
  /** Atomic view key; changing it swaps the grid cleanly without exit/enter ghost overlap across views. */
  readonly viewKey?: string;
  readonly ariaLabel: string;
  readonly testId: string;
}

export function LibraryGrid({
  items,
  collections,
  arrangement,
  query = '',
  rowHeight,
  hasMore = false,
  selectedIds,
  picking = false,
  viewKey,
  ariaLabel,
  testId,
  ...actions
}: LibraryGridProps) {
  const [ref, width] = useContentWidth<HTMLDivElement>();
  const selectionMode = picking || selectedIds.size > 0;

  const layout = useMemo(() => {
    const rows = width < PHONE_MAX_WIDTH ? PHONE_ROWS : { gap: GAP, rowHeight };
    if (arrangement === 'days') {
      return computeDayLayout(items, width, { ...rows, now: Date.now() });
    }
    const found = {
      ...rows,
      rowHeight: Math.max(rows.rowHeight, SEARCH_ROW_HEIGHT),
      caption: CAPTION_HEIGHT,
    };
    return {
      ...computeRows(items, width, arrangement === 'search' ? found : rows),
      headings: NO_HEADINGS,
    };
  }, [arrangement, items, rowHeight, width]);

  const carriedBy = useMemo(
    () =>
      new Map(
        items.map((item) => [
          item.id,
          shownByCollections(
            item.visibility,
            collections.filter((col) => item.collectionIds.includes(col.id)),
          ),
        ]),
      ),
    [collections, items],
  );
  /** What visitors get, not just the picture's own switch. */
  const seenAs = (item: AdminMediaDTO) =>
    item.visibility === 'public' || carriedBy.get(item.id) ? 'public' : 'private';
  const publicCount = items.filter((item) => seenAs(item) === 'public').length;
  const markedVisibility = publicCount * 2 > items.length ? 'private' : 'public';
  const lastHeading = layout.headings[layout.headings.length - 1];

  return (
    <div
      ref={ref}
      className="relative"
      data-picking={selectionMode}
      data-has-selection={selectedIds.size > 0}
    >
      {layout.headings.map((heading) => (
        <h2
          key={heading.key}
          className="sz-day"
          style={{ top: heading.y, left: heading.x, maxWidth: heading.width }}
        >
          {heading.label}
          {/* The last day may continue on the next page, so its count is not known yet */}
          {!(hasMore && heading === lastHeading) && <i className="tabular-nums">{heading.count}</i>}
        </h2>
      ))}
      {width > 0 && (
        <PositionedGrid
          key={viewKey}
          layout={layout}
          ariaLabel={ariaLabel}
          testId={testId}
          renderTile={(tile) => {
            const hit = arrangement === 'search' ? findSearchHit(tile.item, query) : null;
            return (
              <>
                <LibraryTile
                  {...actions}
                  item={tile.item}
                  renderedWidth={tile.w}
                  selected={selectedIds.has(tile.item.id)}
                  selectionMode={selectionMode}
                  marked={seenAs(tile.item) === markedVisibility}
                  carried={carriedBy.get(tile.item.id) ?? null}
                />
                {hit && (
                  <p className="sz-hit-text" data-testid={`library-hit-${tile.item.id}`}>
                    <b>
                      {hit.before}
                      <mark>{hit.match}</mark>
                      {hit.after}
                    </b>
                    {hit.field}
                  </p>
                )}
              </>
            );
          }}
        />
      )}
    </div>
  );
}
