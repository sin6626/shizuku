import type { PublicMediaDTO } from '@shizuku/shared';
import type { Location } from 'react-router';

export interface RectBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

export interface FlipDelta {
  readonly dx: number;
  readonly dy: number;
  readonly sx: number;
  readonly sy: number;
  readonly transform: string;
}

export interface LightboxRouteState {
  readonly backgroundLocation?: Location;
  readonly items?: readonly PublicMediaDTO[];
  /** Every picture the page behind holds; `items` may be only the ones it has loaded so far. Drop numbers count from it. */
  readonly total: number;
  readonly initialIndex?: number;
  readonly originRect?: RectBox;
  readonly triggerMediaId?: string;
  readonly isAdminContext?: boolean;
}

export const LIGHTBOX_MIN_ZOOM = 1;
export const LIGHTBOX_MAX_ZOOM = 4;

/** Below this width the label hangs under the picture instead of beside it. */
export const LABEL_BESIDE_MIN_WIDTH = 860;
export const LABEL_WIDTH = 304;
const LABEL_BELOW_SHARE = 0.36;

interface Picture {
  readonly width: number;
  readonly height: number;
}

/**
 * The pictures before and after show `peek` pixels at the screen's left and right edges. The picture on show keeps
 * `room` clear on both sides, so white wall always stands between it and them. Phones, narrower than the wall's own
 * 700px breakpoint, show only a sliver.
 */
export function peekOf(viewport: Viewport): { readonly peek: number; readonly room: number } {
  return viewport.width >= 700 ? { peek: 64, room: 96 } : { peek: 16, room: 24 };
}

/** Where the wall label hangs, and whether it has room for the title. */
export interface SignPlace {
  /** On the white wall just under the picture, which is too low or too narrow to give up a corner. */
  readonly below: boolean;
  readonly left: number;
  /** How wide the label may get with its title in it; null when the picture is too narrow for a title. */
  readonly maxWidth: number | null;
}

/** A title squeezed narrower than this says nothing; the details have it anyway. */
const TITLE_MIN_WIDTH = 80;

/**
 * The picture gives up its bottom-left corner to the wall label only when the label stays small on it: 20px short of
 * its right edge and at most a third of its height. Without `hover` the label never rests, so on a large touch screen
 * it takes at most a quarter. Otherwise the label hangs just under the picture, where the bottom margin has room for
 * it, and never reaches the picture peeking in on the right.
 */
export function placeSign(frame: RectBox, viewport: Viewport, count: string, hover: boolean): SignPlace {
  const large = viewport.width >= LABEL_BESIDE_MIN_WIDTH;
  // As lightbox.css draws it: three buttons, the 2px gaps, its padding, and the count at most 8px a character.
  const [button, height] = large ? [38, 44] : [42, 46];
  const controls = 3 * button + 4 + 6 + (count ? 2 + 12 + 8 * count.length : 0);
  const share = large && !hover ? 4 : 3;
  const below = frame.width < controls + 40 || frame.height < share * height;
  const room = below ? frame.width : frame.width - 20;
  return {
    below,
    left: Math.min(frame.left, viewport.width - peekOf(viewport).room - controls),
    maxWidth: room >= controls + TITLE_MIN_WIDTH ? room : null,
  };
}

/** Where a picture stands: whole, in the middle, as large as the room around it allows. */
export function standAt(picture: Picture, viewport: Viewport, labelled: boolean): RectBox {
  const beside = viewport.width >= LABEL_BESIDE_MIN_WIDTH;
  const marginX = peekOf(viewport).room;
  const marginY = beside ? 48 : 60;
  // Picture and label are centred together, so the label always stands right next to it.
  const right = labelled && beside ? LABEL_WIDTH : 0;
  const below = labelled && !beside ? Math.round(viewport.height * LABEL_BELOW_SHARE) - marginY : 0;
  const ratio = picture.width > 0 && picture.height > 0 ? picture.width / picture.height : 1;
  const width = Math.min(
    viewport.width - marginX * 2 - right,
    (viewport.height - marginY * 2 - below) * ratio,
  );
  const height = width / ratio;
  return {
    left: (viewport.width - right - width) / 2,
    top: (viewport.height - below - height) / 2,
    width,
    height,
  };
}

/** How far a picture hangs from the one on show, in the order of the wall. */
export type Side = -2 | -1 | 0 | 1 | 2;

export interface Hung<T> {
  readonly item: T;
  readonly side: Side;
  readonly rect: RectBox;
}

/**
 * The picture on show where `standAt` puts it, first, then the ones around it in the order of the wall. The nearest
 * one on each side shows only `peek` at the screen's edge; the one after it waits just beyond, ready to come in.
 */
export function hangAround<T extends Picture>(
  shown: T,
  items: readonly T[],
  index: number,
  viewport: Viewport,
  labelled: boolean,
): Hung<T>[] {
  const { peek, room } = peekOf(viewport);
  const hung: Hung<T>[] = [{ item: shown, side: 0, rect: standAt(shown, viewport, labelled) }];
  for (const way of [-1, 1] as const) {
    // The edge the next picture out starts from, on its side nearest the picture on show.
    let edge = way < 0 ? peek : viewport.width - peek;
    for (const side of way < 0 ? ([-1, -2] as const) : ([1, 2] as const)) {
      const item = index >= 0 ? items[index + side] : undefined;
      if (!item) {
        break;
      }
      const rect = standAt(item, viewport, labelled);
      const left = way < 0 ? edge - rect.width : edge;
      hung.push({ item, side, rect: { ...rect, left } });
      edge = way < 0 ? left - (room - peek) : left + rect.width + (room - peek);
    }
  }
  return hung;
}

/**
 * Computes exact center-anchored FLIP transform mapping `targetRect` visually onto `originRect`
 * with 0px deviation on first/last frames.
 */
export function computeFlipDelta(originRect: RectBox, targetRect: RectBox): FlipDelta | null {
  if (
    originRect.width <= 0 ||
    originRect.height <= 0 ||
    targetRect.width <= 0 ||
    targetRect.height <= 0
  ) {
    return null;
  }

  const originCenterX = originRect.left + originRect.width / 2;
  const originCenterY = originRect.top + originRect.height / 2;
  const targetCenterX = targetRect.left + targetRect.width / 2;
  const targetCenterY = targetRect.top + targetRect.height / 2;

  const dx = originCenterX - targetCenterX;
  const dy = originCenterY - targetCenterY;
  const sx = originRect.width / targetRect.width;
  const sy = originRect.height / targetRect.height;

  return {
    dx,
    dy,
    sx,
    sy,
    transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
  };
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) {
    return LIGHTBOX_MIN_ZOOM;
  }
  return Math.min(LIGHTBOX_MAX_ZOOM, Math.max(LIGHTBOX_MIN_ZOOM, zoom));
}

export function clampPan(
  panX: number,
  panY: number,
  frameWidth: number,
  frameHeight: number,
  zoom: number,
): { readonly x: number; readonly y: number } {
  if (zoom <= LIGHTBOX_MIN_ZOOM) {
    return { x: 0, y: 0 };
  }
  const maxOffsetX = Math.max(0, ((zoom - 1) * frameWidth) / 2);
  const maxOffsetY = Math.max(0, ((zoom - 1) * frameHeight) / 2);
  return {
    x: Math.min(maxOffsetX, Math.max(-maxOffsetX, panX)),
    y: Math.min(maxOffsetY, Math.max(-maxOffsetY, panY)),
  };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function sanitizeExternalUrl(url: string | null | undefined): string | null {
  if (!url) {
    return null;
  }
  const trimmed = url.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function isRectWithinViewport(
  rect: RectBox,
  viewportWidth: number,
  viewportHeight: number,
): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.left + rect.width > 0 &&
    rect.left < viewportWidth &&
    rect.top + rect.height > 0 &&
    rect.top < viewportHeight
  );
}
