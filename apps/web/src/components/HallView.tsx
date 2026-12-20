import type { PublicMediaDTO } from '@shizuku/shared';
import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';

import { useLightboxVisibility } from '../lib/lightbox-context';
import { useReducedMotionFlag } from '../lib/motion';
import type { RectBox } from '../lib/lightbox-math';
import { useTileLink } from '../lib/use-tile-link';
import { PUBLIC_IMAGE_CORS } from '../lib/public-image';
import { DropNo, dropNumber, formatDropDate } from './DropNo';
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
  drop,
  onOpenLightbox,
}: {
  readonly item: PublicMediaDTO;
  /** Its drop number on this wall. */
  readonly drop: number;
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
      {/* Its reflection in the water under the horizon (water.css): the same thumbnail, flipped from the horizon down */}
      <div className="sz-work-mirror" aria-hidden="true">
        <img src={item.thumbUrl} alt="" loading="lazy" decoding="async" draggable={false} crossOrigin={PUBLIC_IMAGE_CORS} />
      </div>
      {/* The label under a work, as a gallery hangs it: its number and name, then the day it was kept and its size */}
      <figcaption>
        <span className="sz-work-name">
          <DropNo n={drop} said={`第 ${drop} 滴`} />
          {item.title && <b>{item.title}</b>}
        </span>
        <span className="sz-work-meta">
          <span className="sz-no">{formatDropDate(item.createdAt)}</span>
          <span className="sz-count">
            {item.width} × {item.height}
          </span>
        </span>
      </figcaption>
    </figure>
  );
}

export interface HallViewProps extends Omit<GalleryViewProps, 'onActionError'> {
  /** Every picture in the list on show, loaded or not; numbers the works. */
  readonly total: number;
  readonly lead?: ReactNode;
  readonly tail?: ReactNode;
}

/** How far a hand has to move before a press on the hall becomes a drag rather than a click. */
const DRAG_SLOP = 4;
/**
 * Every move is one critically damped spring toward a target: it starts at the speed the wall already has (a hand
 * letting go, a glide already under way), never overshoots by itself, and is measured in ms, so 60Hz and 120Hz
 * screens move alike. Settles in roughly 4.7 / OMEGA ms.
 */
const OMEGA = 1 / 110;
/** A let-go wall aims this far ahead of its speed before it settles on the nearest work. */
const COAST_MS = 2 / OMEGA;

/** Keys walk the hall unless the visitor is typing, a menu or the viewer has the keyboard, or the hall is inert. */
function walksWithKeys(event: KeyboardEvent, hall: HTMLElement): boolean {
  const target = event.target as HTMLElement | null;
  return (
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.defaultPrevented &&
    hall.closest('[inert]') === null &&
    !(target?.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"]'))
  );
}

/**
 * Walking the hall with a mouse: a vertical wheel walks sideways, a press-and-drag carries the wall and lets it
 * coast to rest with a work in the middle, ← → step one work, Home and End go to either end. Wheel notches, keys and
 * coasting all run on the one spring above; with reduced motion they jump. Touch keeps the browser's own swipe.
 */
function useHallWalk(hallRef: React.RefObject<HTMLElement | null>) {
  const reduced = useReducedMotionFlag();

  useEffect(() => {
    const hall = hallRef.current;
    if (!hall) {
      return;
    }
    // The spring under way: x(t) = target + (a + b·t)·e^(−ωt) from `since`; idle when frame is 0
    let target = hall.scrollLeft;
    let a = 0;
    let b = 0;
    let since = 0;
    let frame = 0;
    const furthest = () => hall.scrollWidth - hall.clientWidth;
    const at = (now: number) => {
      const t = now - since;
      const e = Math.exp(-OMEGA * t);
      return { x: target + (a + b * t) * e, v: (b - OMEGA * (a + b * t)) * e };
    };
    const step = (now: number) => {
      const { x, v } = at(now);
      if (Math.abs(x - target) < 0.5 && Math.abs(v) < 0.02) {
        hall.scrollLeft = target;
        frame = 0;
        return;
      }
      hall.scrollLeft = x;
      frame = requestAnimationFrame(step);
    };
    /** Glide to `x`, starting from where the wall is and how fast it is already going (px/ms). */
    const glideTo = (x: number, speed?: number) => {
      const now = performance.now();
      const moving = frame ? at(now) : { x: hall.scrollLeft, v: 0 };
      target = Math.min(furthest(), Math.max(0, x));
      if (reduced) {
        cancelAnimationFrame(frame);
        frame = 0;
        hall.scrollLeft = target;
        return;
      }
      a = moving.x - target;
      b = (speed ?? moving.v) + OMEGA * a;
      since = now;
      frame ||= requestAnimationFrame(step);
    };
    const halt = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };
    /** Where the hall rests to put a work's centre in the middle of the screen. */
    const centres = () =>
      [...hall.querySelectorAll<HTMLElement>('.sz-work')].map(
        (work) => work.offsetLeft + work.offsetWidth / 2 - hall.clientWidth / 2,
      );
    const nearest = (x: number) =>
      centres().reduce<number | null>((best, c) => (best === null || Math.abs(c - x) < Math.abs(best - x) ? c : best), null) ?? x;

    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && !event.ctrlKey) {
        event.preventDefault();
        glideTo((frame ? target : hall.scrollLeft) + event.deltaY);
      }
    };

    const onKey = (event: KeyboardEvent) => {
      if (!walksWithKeys(event, hall)) {
        return;
      }
      const now = frame ? target : hall.scrollLeft;
      let to: number | undefined;
      if (event.key === 'ArrowRight') {
        to = centres().find((c) => c > now + 2) ?? furthest();
      } else if (event.key === 'ArrowLeft') {
        to = centres().filter((c) => c < now - 2).at(-1) ?? 0;
      } else if (event.key === 'Home') {
        to = 0;
      } else if (event.key === 'End') {
        to = furthest();
      }
      if (to !== undefined) {
        event.preventDefault();
        glideTo(to);
      }
    };

    let press: { x: number; left: number; moved: boolean; t: number; v: number } | null = null;
    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) {
        return;
      }
      halt();
      delete hall.dataset.dragging;
      press = { x: event.clientX, left: hall.scrollLeft, moved: false, t: event.timeStamp, v: 0 };
    };
    const onMove = (event: PointerEvent) => {
      if (!press) {
        return;
      }
      // Let go outside the hall before the drag began, so no pointerup came here: the press is over
      if ((event.buttons & 1) === 0) {
        press = null;
        delete hall.dataset.dragging;
        return;
      }
      const dx = event.clientX - press.x;
      if (!press.moved && Math.abs(dx) < DRAG_SLOP) {
        return;
      }
      if (!press.moved) {
        press.moved = true;
        hall.setPointerCapture(event.pointerId);
        hall.dataset.dragging = 'true';
      }
      const before = hall.scrollLeft;
      hall.scrollLeft = press.left - dx;
      const dt = Math.max(1, event.timeStamp - press.t);
      // Smoothed speed in px per ms, so one jittery sample does not throw the wall
      press.v = press.v * 0.6 + ((hall.scrollLeft - before) / dt) * 0.4;
      press.t = event.timeStamp;
    };
    const onUp = (event: PointerEvent) => {
      if (!press) {
        return;
      }
      // A hand that stopped before letting go sends no more moves; its last speed is stale, so the wall rests
      const v = event.timeStamp - press.t > 50 ? 0 : press.v;
      const { moved } = press;
      press = null;
      if (!moved) {
        return;
      }
      delete hall.dataset.dragging;
      if (hall.hasPointerCapture(event.pointerId)) {
        hall.releasePointerCapture(event.pointerId);
      }
      // The press was a drag: the click it ends in (dispatched right after this) must not open a picture
      hall.addEventListener('click', swallow, { capture: true, once: true });
      window.setTimeout(() => hall.removeEventListener('click', swallow, { capture: true }), 0);
      glideTo(nearest(hall.scrollLeft + v * COAST_MS), v);
    };
    const swallow = (click: MouseEvent) => {
      click.preventDefault();
      click.stopPropagation();
    };
    const noNativeDrag = (event: DragEvent) => event.preventDefault();

    hall.addEventListener('wheel', onWheel, { passive: false });
    hall.addEventListener('pointerdown', onDown);
    hall.addEventListener('pointermove', onMove);
    hall.addEventListener('pointerup', onUp);
    hall.addEventListener('pointercancel', onUp);
    hall.addEventListener('dragstart', noNativeDrag);
    window.addEventListener('keydown', onKey);
    return () => {
      halt();
      hall.removeEventListener('wheel', onWheel);
      hall.removeEventListener('pointerdown', onDown);
      hall.removeEventListener('pointermove', onMove);
      hall.removeEventListener('pointerup', onUp);
      hall.removeEventListener('pointercancel', onUp);
      hall.removeEventListener('dragstart', noNativeDrag);
      window.removeEventListener('keydown', onKey);
    };
  }, [hallRef, reduced]);
}

/** B · Porcelain hall: works hang on one centre line and the visitor walks sideways. */
export function HallView({ items, total, ariaLabel, testId, onOpenLightbox, lead, tail }: HallViewProps) {
  const hallRef = useRef<HTMLElement>(null);
  useHallWalk(hallRef);

  // The hall arrives after the page has measured itself; tell whoever follows the scroll (the water line) where it stands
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
      {items.map((item, index) => (
        <HallWork
          key={item.id}
          item={item}
          drop={dropNumber(index, total, items.length)}
          onOpenLightbox={onOpenLightbox}
        />
      ))}
      {tail}
    </section>
  );
}
