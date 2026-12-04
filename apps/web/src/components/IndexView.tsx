import type { PublicMediaDTO } from '@shizuku/shared';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { useLightboxVisibility } from '../lib/lightbox-context';
import type { RectBox } from '../lib/lightbox-math';
import { useTileLink } from '../lib/use-tile-link';
import { MediaPrint } from './MediaPrint';
import type { GalleryViewProps } from './SpreadView';

/**
 * On touch, the row passing this height of the screen is the one on show. On phones the picture lies over the top
 * of the list, and the line is where that leaves the first row (see `.sz-index > nav`).
 */
function readingLine(): number {
  const { innerHeight, innerWidth } = window;
  return innerWidth < 700 ? innerHeight * 0.32 + 120 : innerHeight * 0.57;
}

function dayLabel(epochMs: number): string {
  const date = new Date(epochMs);
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function IndexRow({
  item,
  active,
  onActivate,
  onOpenLightbox,
}: {
  readonly item: PublicMediaDTO;
  readonly active: boolean;
  readonly onActivate: (id: string) => void;
  readonly onOpenLightbox: (item: PublicMediaDTO, originRect: RectBox | null) => void;
}) {
  const link = useTileLink(
    (rect) => onOpenLightbox(item, rect),
    () => document.querySelector(`[data-flip-id="${CSS.escape(item.id)}"]`),
  );
  return (
    <Link
      {...link}
      to={`/m/${encodeURIComponent(item.id)}`}
      data-testid={`media-tile-${item.id}`}
      data-index-id={item.id}
      data-active={active}
      onPointerEnter={(event) => event.pointerType === 'mouse' && onActivate(item.id)}
      onFocus={() => onActivate(item.id)}
    >
      <span>{item.title ?? (item.tags.join(' ') || '无题')}</span>
      <i className="tabular-nums">
        {item.width} × {item.height}
      </i>
    </Link>
  );
}

export interface IndexViewProps extends Omit<GalleryViewProps, 'onActionError'> {
  readonly lead?: ReactNode;
  readonly tail?: ReactNode;
}

/** C · Blue-ink index: read titles, see the picture beside them. */
export function IndexView({ items, ariaLabel, testId, onOpenLightbox, lead, tail }: IndexViewProps) {
  const listRef = useRef<HTMLElement>(null);
  const plateRef = useRef<HTMLDivElement>(null);
  const [activeId, setActiveId] = useState(items[0]?.id ?? '');
  const { hiddenMediaId } = useLightboxVisibility();
  const active = items.find((item) => item.id === activeId) ?? items[0];

  const viewerOpenRef = useRef(false);
  viewerOpenRef.current = hiddenMediaId !== null;

  // Follow the viewer while it covers this page: its picture is the one on show here, and the list waits at its row.
  useLayoutEffect(() => {
    if (!hiddenMediaId) {
      return;
    }
    setActiveId(hiddenMediaId);
    const row = listRef.current?.querySelector(`[data-index-id="${CSS.escape(hiddenMediaId)}"]`);
    if (!row || !plateRef.current) {
      return;
    }
    const { left, top, bottom } = row.getBoundingClientRect();
    const plate = plateRef.current.getBoundingClientRect();
    // On phones the picture lies over the top of the list.
    const visibleFrom = plate.left <= left ? plate.bottom : 0;
    if (bottom <= visibleFrom || top >= window.innerHeight) {
      const toLine = (top + bottom) / 2 - readingLine();
      window.scrollBy({ top: toLine, behavior: 'instant' });
    }
  }, [hiddenMediaId, items]);

  // Touch has no hover, so the row passing the reading line is the one on show.
  useEffect(() => {
    const list = listRef.current;
    if (!list || !window.matchMedia('(hover: none), (max-width: 699px)').matches) {
      return;
    }
    const line = readingLine();
    const observer = new IntersectionObserver(
      (entries) => {
        const row = entries.find((entry) => entry.isIntersecting)?.target as HTMLElement | undefined;
        if (row?.dataset.indexId && !viewerOpenRef.current) {
          setActiveId(row.dataset.indexId);
        }
      },
      { rootMargin: `${8 - line}px 0px ${line + 8 - window.innerHeight}px 0px` },
    );
    list.querySelectorAll('[data-index-id]').forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, [items]);

  let lastDay = '';
  return (
    <div className="sz-index" data-view="index">
      <nav ref={listRef} aria-label={ariaLabel} data-testid={testId}>
        {lead}
        {items.map((item) => {
          const day = dayLabel(item.createdAt);
          const heading = day === lastDay ? null : <h2>{day}</h2>;
          lastDay = day;
          return (
            <div key={item.id}>
              {heading}
              <IndexRow
                item={item}
                active={item.id === active?.id}
                onActivate={setActiveId}
                onOpenLightbox={onOpenLightbox}
              />
            </div>
          );
        })}
        {tail}
      </nav>
      <div ref={plateRef} className="sz-plate">
        {active && (
          <div
            key={active.id}
            data-testid="index-preview"
            data-flip-id={active.id}
            style={
              {
                '--ratio': active.width / active.height,
                visibility: hiddenMediaId === active.id ? 'hidden' : undefined,
              } as React.CSSProperties
            }
          >
            <MediaPrint item={active} renderedWidth={840} eager />
          </div>
        )}
      </div>
    </div>
  );
}
