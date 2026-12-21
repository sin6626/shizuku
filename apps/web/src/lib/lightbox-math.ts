import type { AdminMediaDTO, PublicMediaDTO } from '@shizuku/shared';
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
  /** The library's own records of `items`, which carry everything the owner's sheet shows but the original's address. */
  readonly owned?: readonly AdminMediaDTO[];
  readonly initialIndex?: number;
  readonly originRect?: RectBox;
  readonly triggerMediaId?: string;
  readonly isAdminContext?: boolean;
}

export const LIGHTBOX_MIN_ZOOM = 1;
export const LIGHTBOX_MAX_ZOOM = 4;

/** From this width the viewer's words stand beside the picture, and the library's sheet beside its light table. */
export const LABEL_BESIDE_MIN_WIDTH = 860;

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

/** Where the public viewer's words stand: beside the picture, or in a row under it. */
export interface WordsPlace {
  readonly beside: boolean;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** A picture in the public viewer, and the room kept for its words whether they are showing or not. */
export interface Room {
  readonly frame: RectBox;
  readonly words: WordsPlace;
}

export const WORDS_COLUMN = 300;
const WORDS_GAP = 48;
/** The row under a picture too wide for the column: one line on a large screen, three on a phone. */
const WORDS_ROW_WIDE = 76;
const WORDS_ROW_NARROW = 136;

/**
 * The public viewer keeps the room for a picture's words from the start, settled by its shape alone, so showing or
 * hiding them never moves the picture, and nothing the visitor does moves the words. On a large screen a picture that
 * leaves room for a 300px column at full height stands beside it, the two centred together; a wider one gives up a
 * row under itself. A phone always keeps the row. The top leaves room for the name and the close.
 */
export function roomFor(picture: Picture, viewport: Viewport): Room {
  const wide = viewport.width >= LABEL_BESIDE_MIN_WIDTH;
  const { room } = peekOf(viewport);
  const [top, bottom] = wide ? [84, 56] : [64, 20];
  const tall = Math.max(1, viewport.height - top - bottom);
  const ratio = picture.width > 0 && picture.height > 0 ? picture.width / picture.height : 1;
  const across = viewport.width - room * 2;
  if (wide && tall * ratio + WORDS_GAP + WORDS_COLUMN <= across) {
    const width = tall * ratio;
    const left = (viewport.width - (width + WORDS_GAP + WORDS_COLUMN)) / 2;
    return {
      frame: { left, top, width, height: tall },
      words: { beside: true, left: left + width + WORDS_GAP, top, width: WORDS_COLUMN, height: tall },
    };
  }
  const row = wide ? WORDS_ROW_WIDE : WORDS_ROW_NARROW;
  const space = Math.max(1, tall - row);
  const width = Math.min(space * ratio, across);
  const height = width / ratio;
  const frame = { left: (viewport.width - width) / 2, top: top + (space - height) / 2, width, height };
  // The row is never narrower than a title and a date need, even under a long screenshot
  const wordsWidth = Math.min(across, Math.max(width, wide ? 480 : across));
  return {
    frame,
    words: {
      beside: false,
      left: (viewport.width - wordsWidth) / 2,
      top: frame.top + height + 20,
      width: wordsWidth,
      height: row - 20,
    },
  };
}

/** The library viewer: the sheet to write on beside the light table, its bar, and the strip of the wall at its foot. */
export const SHEET_WIDTH = 384;
export const TABLE_BAR = 56;
export const TABLE_STRIP = 104;

/** The light table's own box, where the picture stands: beside the sheet on a large screen, above it on a phone. */
export function tableFor(viewport: Viewport): { readonly width: number; readonly top: number; readonly bottom: number } {
  if (viewport.width >= LABEL_BESIDE_MIN_WIDTH) {
    return { width: viewport.width - SHEET_WIDTH, top: TABLE_BAR, bottom: viewport.height - TABLE_STRIP };
  }
  return { width: viewport.width, top: TABLE_BAR, bottom: Math.round(viewport.height * 0.46) };
}

/**
 * Where a picture stands on the light table: whole, as large as the table allows inside its margins, in its middle.
 * The table never changes size, so nothing written on the sheet ever moves the picture.
 */
export function standOnTable(picture: Picture, viewport: Viewport): RectBox {
  const table = tableFor(viewport);
  const [mx, my] = viewport.width >= LABEL_BESIDE_MIN_WIDTH ? [48, 24] : [16, 12];
  const ratio = picture.width > 0 && picture.height > 0 ? picture.width / picture.height : 1;
  const boxW = Math.max(1, table.width - mx * 2);
  const boxH = Math.max(1, table.bottom - table.top - my * 2);
  const width = Math.min(boxW, boxH * ratio);
  const height = width / ratio;
  return {
    left: (table.width - width) / 2,
    top: table.top + (table.bottom - table.top - height) / 2,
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
 * The picture on show where `stand` puts it, first, then the ones around it in the order of the wall. The nearest
 * one on each side shows only `peek` at the screen's edge; the one after it waits just beyond, ready to come in.
 */
export function hangAround<T extends Picture>(
  shown: T,
  items: readonly T[],
  index: number,
  viewport: Viewport,
  stand: (picture: T) => RectBox,
  spacing: { readonly peek: number; readonly room: number } = peekOf(viewport),
): Hung<T>[] {
  const { peek, room } = spacing;
  const hung: Hung<T>[] = [{ item: shown, side: 0, rect: stand(shown) }];
  for (const way of [-1, 1] as const) {
    // The edge the next picture out starts from, on its side nearest the picture on show.
    let edge = way < 0 ? peek : viewport.width - peek;
    for (const side of way < 0 ? ([-1, -2] as const) : ([1, 2] as const)) {
      const item = index >= 0 ? items[index + side] : undefined;
      if (!item) {
        break;
      }
      const rect = stand(item);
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
