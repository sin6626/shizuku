import type { PublicMediaDTO } from '@shizuku/shared';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';

import { computeRows, type PlacedTile } from '../lib/gallery-layout';
import { useLightboxVisibility } from '../lib/lightbox-context';
import type { RectBox } from '../lib/lightbox-math';
import { useTileLink } from '../lib/use-tile-link';
import { DropNo, dropNumber, formatDropDate } from './DropNo';
import { MediaPrint } from './MediaPrint';
import { useContentWidth } from './PositionedGrid';
import type { GalleryViewProps } from './WallRows';

/**
 * On touch, the picture passing this height of the screen is the one on show. On phones the picture lies over the
 * top of the list, and the line is where that leaves the first row (see `.sz-index > nav`).
 */
function readingLine(): number {
  const { innerHeight, innerWidth } = window;
  return innerWidth < 700 ? innerHeight * 0.32 + 120 : innerHeight * 0.57;
}

function dayLabel(epochMs: number): string {
  const date = new Date(epochMs);
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

const STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** A small print on the contact sheet: blue and white, in colour while it is the one on show. */
const SheetPrint = memo(function SheetPrint({
  tile,
  active,
  eager,
  onActivate,
  onOpenLightbox,
}: {
  readonly tile: PlacedTile<PublicMediaDTO>;
  readonly active: boolean;
  readonly eager: boolean;
  readonly onActivate: (id: string) => void;
  readonly onOpenLightbox: (item: PublicMediaDTO, originRect: RectBox | null) => void;
}) {
  const { item } = tile;
  // The viewer grows out of the big picture, or out of this print when the picture shows another one (a tap).
  const link = useTileLink(
    (rect) => onOpenLightbox(item, rect),
    () => document.querySelector(`[data-flip-id="${CSS.escape(item.id)}"]`) ?? link.ref.current,
  );
  return (
    <Link
      {...link}
      to={`/m/${encodeURIComponent(item.id)}`}
      data-testid={`media-tile-${item.id}`}
      data-index-id={item.id}
      data-active={active}
      aria-label={item.title ?? `${dayLabel(item.createdAt)}存的图`}
      style={{ left: tile.x, top: tile.y, width: tile.w, height: tile.h }}
      onPointerEnter={(event) => event.pointerType === 'mouse' && onActivate(item.id)}
      onFocus={() => onActivate(item.id)}
    >
      <MediaPrint item={item} renderedWidth={tile.w} keepMono eager={eager} />
    </Link>
  );
});

export interface IndexViewProps extends Omit<GalleryViewProps, 'onActionError'> {
  /** Every picture in the list on show, loaded or not; numbers the drops. */
  readonly total: number;
  readonly lead?: ReactNode;
  readonly tail?: ReactNode;
}

/** C · Contact sheet: every picture small and uncropped, day by day, the one on show large beside them. */
export function IndexView({ items, total, ariaLabel, testId, onOpenLightbox, lead, tail }: IndexViewProps) {
  const listRef = useRef<HTMLElement>(null);
  const plateRef = useRef<HTMLDivElement>(null);
  const [sheetRef, width] = useContentWidth<HTMLDivElement>();
  const [activeId, setActiveId] = useState(items[0]?.id ?? '');
  const { hiddenMediaId } = useLightboxVisibility();
  const activeIndex = Math.max(0, items.findIndex((item) => item.id === activeId));
  const drop = dropNumber(Math.max(total, items.length), activeIndex);
  const active = items[activeIndex];

  const viewerOpenRef = useRef(false);
  viewerOpenRef.current = hiddenMediaId !== null;

  const days = useMemo(() => {
    const grouped: { label: string; items: PublicMediaDTO[] }[] = [];
    for (const item of items) {
      const label = dayLabel(item.createdAt);
      const last = grouped.at(-1);
      if (last?.label === label) {
        last.items.push(item);
      } else {
        grouped.push({ label, items: [item] });
      }
    }
    const rowHeight = window.innerWidth < 700 ? 76 : 92;
    return grouped.map((day) => ({
      ...day,
      layout: computeRows(day.items, width, { gap: 4, rowHeight, stretch: 0.25, fill: true }),
    }));
  }, [items, width]);

  /** Brings a print into the part of the screen nothing lies over, at the reading line. */
  const showPrint = (id: string) => {
    const print = listRef.current?.querySelector(`[data-index-id="${CSS.escape(id)}"]`);
    if (!print || !plateRef.current) {
      return;
    }
    const { left, top, bottom } = print.getBoundingClientRect();
    const plate = plateRef.current.getBoundingClientRect();
    // On phones the picture lies over the top of the list; elsewhere only the top bar does.
    const visibleFrom = plate.left <= left ? plate.bottom : plate.top;
    if (top < visibleFrom || bottom > window.innerHeight) {
      window.scrollBy({ top: (top + bottom) / 2 - readingLine(), behavior: 'instant' });
    }
  };

  // Follow the viewer while it covers this page: its picture is the one on show here, and the list waits at it.
  useLayoutEffect(() => {
    if (hiddenMediaId) {
      setActiveId(hiddenMediaId);
      showPrint(hiddenMediaId);
    }
  }, [hiddenMediaId, items, width]);

  // Arrow keys step through the pictures in order while the page (not a control in the top bar) has the keyboard.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const step = STEPS[event.key];
      const focus = document.activeElement;
      if (
        !step ||
        viewerOpenRef.current ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        (focus !== document.body && !listRef.current?.contains(focus))
      ) {
        return;
      }
      const next = items[Math.min(items.length - 1, Math.max(0, activeIndex + step))];
      if (!next) {
        return;
      }
      event.preventDefault();
      listRef.current
        ?.querySelector<HTMLElement>(`[data-index-id="${CSS.escape(next.id)}"]`)
        ?.focus({ preventScroll: true });
      setActiveId(next.id);
      showPrint(next.id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items, activeIndex]);

  // Touch has no hover, so the row passing the reading line puts its first picture on show.
  useEffect(() => {
    const list = listRef.current;
    if (!list || !window.matchMedia('(hover: none), (max-width: 699px)').matches) {
      return;
    }
    const line = readingLine();
    const observer = new IntersectionObserver(
      (entries) => {
        const print = entries.find((entry) => entry.isIntersecting)?.target as HTMLElement | undefined;
        if (print?.dataset.indexId && !viewerOpenRef.current) {
          setActiveId(print.dataset.indexId);
        }
      },
      { rootMargin: `${8 - line}px 0px ${line + 8 - window.innerHeight}px 0px` },
    );
    list.querySelectorAll('[data-index-id]').forEach((print) => observer.observe(print));
    return () => observer.disconnect();
  }, [items, width]);

  const format = active?.mimeType.split('/')[1]?.toUpperCase();
  let shown = 0;
  return (
    <div className="sz-index" data-view="index">
      <nav ref={listRef} aria-label={ariaLabel} data-testid={testId}>
        {lead}
        <div ref={sheetRef}>
          {width > 0 &&
            days.map((day) => (
              <section key={day.label}>
                <h2>
                  <span className="sz-no">{formatDropDate(day.items[0]!.createdAt)}</span>
                  <span className="sz-count">{day.items.length} 张</span>
                </h2>
                <div className="sz-contact" style={{ height: day.layout.height }}>
                  {day.layout.tiles.map((tile) => (
                    <SheetPrint
                      key={tile.item.id}
                      tile={tile}
                      active={tile.item.id === active?.id}
                      eager={(shown += 1) <= 24}
                      onActivate={setActiveId}
                      onOpenLightbox={onOpenLightbox}
                    />
                  ))}
                </div>
              </section>
            ))}
        </div>
        {tail}
      </nav>
      <div ref={plateRef} className="sz-plate">
        {active && (
          <figure>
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
            <figcaption data-testid="index-caption">
              {active.title && <b>{active.title}</b>}
              <DropNo n={drop} said={`第 ${drop} 滴`} />
              <span className="sz-count">
                {active.width} × {active.height}
                {format && ` · ${format}`}
              </span>
              <span className="sz-no">{formatDropDate(active.createdAt)}</span>
            </figcaption>
          </figure>
        )}
      </div>
    </div>
  );
}
