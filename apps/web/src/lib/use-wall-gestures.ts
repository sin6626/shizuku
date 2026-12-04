import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

import { clampPan, clampZoom, LIGHTBOX_MIN_ZOOM, type RectBox } from './lightbox-math';

/** A closer look at the picture in front, or how far a drag has carried it. */
export interface Lens {
  readonly zoom: number;
  readonly x: number;
  readonly y: number;
}

export const REST: Lens = { zoom: LIGHTBOX_MIN_ZOOM, x: 0, y: 0 };

/** The picture before this one, or the one after it. */
export type Direction = -1 | 1;

const DRAG_START_PX = 6;
const SWIPE_PX = 56;
const FLICK_PX = 16;
const FLICK_PX_PER_MS = 0.5;

export interface WallGestures {
  /** Comes closer (or backs off) while the point under the pointer stays where it is. */
  readonly zoomAt: (clientX: number, clientY: number, zoom: number) => void;
  readonly pointerProps: Record<
    'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel',
    (event: ReactPointerEvent<HTMLElement>) => void
  >;
}

export interface WallGestureOptions {
  readonly rootRef: RefObject<HTMLElement | null>;
  /** Scrolls by itself, so the wheel belongs to it. */
  readonly labelRef: RefObject<HTMLElement | null>;
  readonly frame: RectBox;
  readonly lens: Lens;
  readonly setLens: (next: Lens) => void;
  readonly isOpen: () => boolean;
  readonly onTap: (clientX: number, clientY: number) => void;
  /** Goes to the next picture that way; false when there is none. */
  readonly onStep: (direction: Direction) => boolean;
  /** The picture was pulled down and let go; false when there is nothing to go back to. */
  readonly onPull: () => boolean;
  readonly onRest: () => void;
}

interface Drag {
  readonly x: number;
  readonly y: number;
  readonly at: number;
  readonly lens: Lens;
  /** Set once the pointer has clearly moved. A drag keeps the direction it started in. */
  axis: 'x' | 'y' | null;
}

function distanceBetween(points: Iterable<{ x: number; y: number }>): number {
  const [a, b] = [...points];
  return a && b ? Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)) : 1;
}

/** Zoom, swipe and pull in front of a picture. Everything that moves away from it is the caller's. */
export function useWallGestures(options: WallGestureOptions): WallGestures {
  const { rootRef, labelRef, frame, lens, setLens, isOpen } = options;
  const lensRef = useRef(lens);
  lensRef.current = lens;

  const zoomAt = (clientX: number, clientY: number, wanted: number) => {
    const zoom = clampZoom(wanted);
    const { zoom: now, x, y } = lensRef.current;
    const px = clientX - (frame.left + frame.width / 2);
    const py = clientY - (frame.top + frame.height / 2);
    const pan = clampPan(
      px - ((px - x) * zoom) / now,
      py - ((py - y) * zoom) / now,
      frame.width,
      frame.height,
      zoom,
    );
    setLens({ zoom, ...pan });
  };

  const latest = useRef({ isOpen, zoomAt });
  latest.current = { isOpen, zoomAt };

  // React's own wheel events are passive, and the page behind must not scroll.
  useEffect(() => {
    const root = rootRef.current;
    const onWheel = (event: WheelEvent) => {
      if (labelRef.current?.contains(event.target as Node)) {
        return;
      }
      event.preventDefault();
      if (latest.current.isOpen()) {
        const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.003));
        latest.current.zoomAt(event.clientX, event.clientY, lensRef.current.zoom * factor);
      }
    };
    root?.addEventListener('wheel', onWheel, { passive: false });
    return () => root?.removeEventListener('wheel', onWheel);
  }, [labelRef, rootRef]);

  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const dragRef = useRef<Drag | null>(null);
  const pinchRef = useRef<{ distance: number; zoom: number } | null>(null);

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (!isOpen() || event.button !== 0) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = { x: event.clientX, y: event.clientY };
    const pointers = pointersRef.current.set(event.pointerId, point);
    if (pointers.size === 2) {
      const { zoom } = lensRef.current;
      pinchRef.current = { distance: distanceBetween(pointers.values()), zoom };
      dragRef.current = null;
    } else if (pointers.size === 1) {
      dragRef.current = { ...point, at: event.timeStamp, lens: lensRef.current, axis: null };
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const pointers = pointersRef.current;
    if (!pointers.has(event.pointerId)) {
      return;
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const pinch = pinchRef.current;
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const zoom = (pinch.zoom * distanceBetween(pointers.values())) / pinch.distance;
      zoomAt((a!.x + b!.x) / 2, (a!.y + b!.y) / 2, zoom);
      return;
    }
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.axis && Math.hypot(dx, dy) > DRAG_START_PX) {
      drag.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    }
    if (!drag.axis) {
      return;
    }
    const { zoom, x, y } = drag.lens;
    // Zoomed in, the drag moves over the picture. At rest it turns to the next one or pulls this one down, 1:1.
    setLens({
      zoom,
      ...(zoom > LIGHTBOX_MIN_ZOOM
        ? clampPan(x + dx, y + dy, frame.width, frame.height, zoom)
        : drag.axis === 'x'
          ? { x: dx, y: 0 }
          : { x: 0, y: Math.max(0, dy) }),
    });
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLElement>) => {
    pointersRef.current.delete(event.pointerId);
    const drag = dragRef.current;
    pinchRef.current = null;
    dragRef.current = null;
    const cancelled = event.type === 'pointercancel';
    if (!drag?.axis) {
      if (drag && !cancelled) {
        options.onTap(event.clientX, event.clientY);
      }
      return;
    }
    const { zoom, x, y } = lensRef.current;
    if (zoom > LIGHTBOX_MIN_ZOOM) {
      return;
    }
    const travel = Math.abs(x) + y;
    const far =
      travel > SWIPE_PX ||
      (travel > FLICK_PX && travel / Math.max(1, event.timeStamp - drag.at) > FLICK_PX_PER_MS);
    const left =
      !cancelled && far && (drag.axis === 'x' ? options.onStep(x < 0 ? 1 : -1) : options.onPull());
    if (!left) {
      options.onRest();
    }
  };

  return {
    zoomAt,
    pointerProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
    },
  };
}
