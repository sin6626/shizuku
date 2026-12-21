import type { PublicMediaDTO } from '@shizuku/shared';
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { Link } from 'react-router';

import { useLightboxVisibility } from '../lib/lightbox-context';
import { useReducedMotionFlag } from '../lib/motion';
import type { RectBox } from '../lib/lightbox-math';
import { useTileLink } from '../lib/use-tile-link';
import { stillStir, stirAfter, type FloorHandle, type FloorWork } from '../lib/water';
import { DropNo, dropNumber, formatDropDate } from './DropNo';
import { MediaPrint } from './MediaPrint';
import type { GalleryViewProps } from './WallRows';
import { FloorWater } from './WaterCanvas';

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
  mirror,
  onOpenLightbox,
}: {
  readonly item: PublicMediaDTO;
  /** Its drop number on this wall. */
  readonly drop: number;
  /** Its thumbnail's host answered without CORS, so the floor cannot draw its reflection and the work hangs its own. */
  readonly mirror: boolean;
  readonly onOpenLightbox: (item: PublicMediaDTO, originRect: RectBox | null) => void;
}) {
  const ratio = item.width / item.height;
  const { hiddenMediaId } = useLightboxVisibility();
  const link = useTileLink((rect) => onOpenLightbox(item, rect));

  return (
    <figure
      data-testid={`media-card-${item.id}`}
      data-reflect={item.thumbUrl}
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
      {/* Only when the floor cannot reflect it (water.css): the same thumbnail, flipped from the horizon down. Its host
          refused this thumbnail a CORS answer, so unlike every other public picture (lib/public-image.ts) it is loaded
          without asking for one: crossOrigin is left out on purpose. */}
      {mirror && (
        <div className="sz-work-mirror" aria-hidden="true">
          <img src={item.thumbUrl} alt="" loading="lazy" decoding="async" draggable={false} crossOrigin={undefined} />
        </div>
      )}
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
 *
 * The floor's water (FloorWater) is drawn in the same frame, after the hall has moved: one loop steps the spring,
 * then reads where the hall stands however it got there (the spring, a hand dragging, the browser's own wheel or
 * touch scrolling), feels how fast it is going (stirAfter) and hands both to the floor, so the reflections never lag
 * the works by a frame. The loop runs while the hall is shown; with reduced motion it runs only for a frame after each
 * move, and the floor stays still.
 */
function useHallWalk(
  hallRef: React.RefObject<HTMLElement | null>,
  floor: MutableRefObject<FloorHandle | null>,
  layout: MutableRefObject<number>,
) {
  const reduced = useReducedMotionFlag();

  useEffect(() => {
    const hall = hallRef.current;
    if (!hall) {
      return;
    }
    // The spring under way: x(t) = target + (a + b·t)·e^(−ωt) from `since`; idle when not gliding
    let target = hall.scrollLeft;
    let a = 0;
    let b = 0;
    let since = 0;
    let gliding = false;
    let loop = 0;
    let walked = stillStir(hall.scrollLeft);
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
        gliding = false;
        return;
      }
      hall.scrollLeft = x;
    };
    /** Where the works stand on screen, for their reflections; a work the viewer has lifted off the wall has none. */
    const works = (): FloorWork[] => {
      const origin = hall.getBoundingClientRect().left - hall.scrollLeft;
      return [...hall.querySelectorAll<HTMLElement>('.sz-work')]
        .filter((work) => work.dataset.reflect && work.style.visibility !== 'hidden')
        .map((work) => ({
          src: work.dataset.reflect!,
          left: origin + work.offsetLeft,
          width: work.offsetWidth,
          height: work.offsetHeight,
        }));
    };
    const tick = (now: number) => {
      loop = 0;
      if (gliding) {
        step(now);
      }
      walked = stirAfter(walked, hall.scrollLeft, now);
      const stir = reduced ? 0 : walked.stir;
      floor.current?.frame(now, { scroll: walked.scroll, stir, layout: layout.current, works });
      // Said on the hall for whoever checks it: whether the water is being stirred
      const water = stir > 0.01 ? 'stirred' : 'still';
      if (hall.dataset.water !== water) {
        hall.dataset.water = water;
      }
      if (gliding || !reduced) {
        loop = requestAnimationFrame(tick);
      }
    };
    const wake = () => {
      loop ||= requestAnimationFrame(tick);
    };
    /** Glide to `x`, starting from where the wall is and how fast it is already going (px/ms). */
    const glideTo = (x: number, speed?: number) => {
      const now = performance.now();
      const moving = gliding ? at(now) : { x: hall.scrollLeft, v: 0 };
      target = Math.min(furthest(), Math.max(0, x));
      if (reduced) {
        gliding = false;
        hall.scrollLeft = target;
        return;
      }
      a = moving.x - target;
      b = (speed ?? moving.v) + OMEGA * a;
      since = now;
      gliding = true;
      wake();
    };
    const halt = () => {
      gliding = false;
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
        glideTo((gliding ? target : hall.scrollLeft) + event.deltaY);
      }
    };

    const onKey = (event: KeyboardEvent) => {
      if (!walksWithKeys(event, hall)) {
        return;
      }
      const now = gliding ? target : hall.scrollLeft;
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

    // More pictures or a new size move the works without a walk; any move asks for a frame
    const resized = new ResizeObserver(() => {
      layout.current += 1;
      wake();
    });
    resized.observe(hall);
    hall.addEventListener('scroll', wake, { passive: true });
    wake();
    hall.addEventListener('wheel', onWheel, { passive: false });
    hall.addEventListener('pointerdown', onDown);
    hall.addEventListener('pointermove', onMove);
    hall.addEventListener('pointerup', onUp);
    hall.addEventListener('pointercancel', onUp);
    hall.addEventListener('dragstart', noNativeDrag);
    window.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(loop);
      resized.disconnect();
      hall.removeEventListener('scroll', wake);
      hall.removeEventListener('wheel', onWheel);
      hall.removeEventListener('pointerdown', onDown);
      hall.removeEventListener('pointermove', onMove);
      hall.removeEventListener('pointerup', onUp);
      hall.removeEventListener('pointercancel', onUp);
      hall.removeEventListener('dragstart', noNativeDrag);
      window.removeEventListener('keydown', onKey);
    };
  }, [hallRef, floor, layout, reduced]);
}

/** B · Porcelain hall: works hang on one centre line and the visitor walks sideways. */
export function HallView({ items, total, ariaLabel, testId, onOpenLightbox, lead, tail }: HallViewProps) {
  const hallRef = useRef<HTMLElement>(null);
  const floor = useRef<FloorHandle | null>(null);
  const layout = useRef(0);
  const { hiddenMediaId } = useLightboxVisibility();
  useHallWalk(hallRef, floor, layout);
  // Thumbnails whose host answered without CORS: their works hang a plain reflection of their own
  const [refused, setRefused] = useState<ReadonlySet<string>>(() => new Set());
  const refuse = useCallback(
    (src: string) => setRefused((now) => (now.has(src) ? now : new Set([...now, src]))),
    [],
  );
  // Works that leave the wall (a filter, another collection) are forgotten on both sides together, so one that comes
  // back has its thumbnail asked for again and, if refused again, its plain reflection hung again
  useEffect(() => {
    const hung = new Set(items.map((item) => item.thumbUrl));
    floor.current?.keep(hung);
    setRefused((now) => ([...now].every((src) => hung.has(src)) ? now : new Set([...now].filter((src) => hung.has(src)))));
  }, [items]);

  // The hall arrives after the page has measured itself, grows as pages arrive, and lends a work to the viewer and
  // gets it back: tell whoever follows the scroll (the water line, the floor and its reflections) where it stands
  useEffect(() => {
    layout.current += 1;
    hallRef.current?.dispatchEvent(new Event('scroll'));
  }, [items, hiddenMediaId]);

  return (
    <>
      <FloorWater floor={floor} onRefused={refuse} />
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
            mirror={refused.has(item.thumbUrl)}
            onOpenLightbox={onOpenLightbox}
          />
        ))}
        {tail}
      </section>
    </>
  );
}
