import type { PublicMediaDTO } from '@shizuku/shared';
import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';

import { useLightboxVisibility } from '../lib/lightbox-context';
import type { RectBox } from '../lib/lightbox-math';
import { useTileLink } from '../lib/use-tile-link';
import { MediaPrint } from './MediaPrint';
import type { GalleryViewProps } from './WallRows';

/** Share of the wall height a work takes; landscapes hang lower so areas feel even. */
function hangingShare(ratio: number): number {
  if (ratio > 1.2) {
    return 0.56;
  }
  return ratio > 0.9 ? 0.62 : 0.78;
}

function HallWork({
  item,
  onOpenLightbox,
}: {
  readonly item: PublicMediaDTO;
  readonly onOpenLightbox: (item: PublicMediaDTO, originRect: RectBox | null) => void;
}) {
  const ratio = item.width / item.height;
  const { hiddenMediaId } = useLightboxVisibility();
  const link = useTileLink((rect) => onOpenLightbox(item, rect));

  return (
    <figure
      data-testid={`media-card-${item.id}`}
      className="sz-work"
      style={
        {
          '--ratio': ratio,
          '--share': hangingShare(ratio),
          visibility: hiddenMediaId === item.id ? 'hidden' : undefined,
        } as React.CSSProperties
      }
    >
      <MediaPrint item={item} renderedWidth={640}>
        <Link
          {...link}
          to={`/m/${encodeURIComponent(item.id)}`}
          data-testid={`media-tile-${item.id}`}
          data-flip-id={item.id}
          aria-label={item.title ?? '查看图片'}
          className="sz-hit"
        />
      </MediaPrint>
      <figcaption>
        {item.title}
        {item.tags[0] && <span>{item.tags[0]}</span>}
      </figcaption>
    </figure>
  );
}

export interface HallViewProps extends Omit<GalleryViewProps, 'onActionError'> {
  readonly lead?: ReactNode;
  readonly tail?: ReactNode;
}

/** B · Porcelain hall: works hang on one centre line and the visitor walks sideways. */
export function HallView({ items, ariaLabel, testId, onOpenLightbox, lead, tail }: HallViewProps) {
  const hallRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const hall = hallRef.current;
    if (!hall) {
      return;
    }
    // A vertical wheel walks along the wall; trackpads that already scroll sideways are left alone.
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && !event.ctrlKey) {
        event.preventDefault();
        hall.scrollLeft += event.deltaY;
      }
    };
    hall.addEventListener('wheel', onWheel, { passive: false });
    return () => hall.removeEventListener('wheel', onWheel);
  }, []);

  // The hall arrives after the page has measured itself; tell whoever follows the scroll (the drop in the icon) where it stands
  useEffect(() => {
    hallRef.current?.dispatchEvent(new Event('scroll'));
  }, [items]);

  return (
    <section
      ref={hallRef}
      aria-label={ariaLabel}
      data-testid={testId}
      data-view="hall"
      className="sz-hall no-scrollbar"
    >
      {lead}
      {items.map((item) => (
        <HallWork key={item.id} item={item} onOpenLightbox={onOpenLightbox} />
      ))}
      {tail}
    </section>
  );
}
