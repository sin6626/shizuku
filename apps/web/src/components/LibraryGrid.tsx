import type { AdminMediaDTO } from '@shizuku/shared';
import { useMemo } from 'react';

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
  /** `days` groups by arrival, `flat` is one run of pictures, `search` adds the words that matched. */
  readonly arrangement: 'days' | 'flat' | 'search';
  readonly query?: string;
  readonly rowHeight: number;
  readonly hasMore?: boolean;
  readonly selectedIds: ReadonlySet<string>;
  readonly ariaLabel: string;
  readonly testId: string;
}

export function LibraryGrid({
  items,
  arrangement,
  query = '',
  rowHeight,
  hasMore = false,
  selectedIds,
  ariaLabel,
  testId,
  ...actions
}: LibraryGridProps) {
  const [ref, width] = useContentWidth<HTMLDivElement>();
  const selectionMode = selectedIds.size > 0;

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

  const publicCount = items.filter((item) => item.visibility === 'public').length;
  const markedVisibility = publicCount * 2 > items.length ? 'private' : 'public';
  const lastHeading = layout.headings[layout.headings.length - 1];

  return (
    <div ref={ref} className="relative" data-picking={selectionMode}>
      {layout.headings.map((heading) => (
        <h2 key={heading.key} className="sz-day" style={{ top: heading.y }}>
          {heading.label}
          {/* The last day may continue on the next page, so its count is not known yet */}
          {!(hasMore && heading === lastHeading) && <i className="tabular-nums">{heading.count}</i>}
        </h2>
      ))}
      {width > 0 && (
        <PositionedGrid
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
                  marked={tile.item.visibility === markedVisibility}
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
