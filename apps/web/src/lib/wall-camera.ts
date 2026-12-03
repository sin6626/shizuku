import type { PlacedTile } from './gallery-layout';
import type { RectBox } from './lightbox-math';

type Tile = PlacedTile<unknown>;

/** Where the viewer stands: the wall drawn at `scale`, its top left corner at (`x`, `y`) on screen. */
export interface Camera {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
  /** Blank wall opened for the label: every picture starting past `from` (wall units) moves by `size` pixels. */
  readonly room: { readonly axis: 'x' | 'y'; readonly from: number; readonly size: number } | null;
}

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/** Below this width the label hangs under the picture instead of beside it. */
export const LABEL_BESIDE_MIN_WIDTH = 860;
export const LABEL_WIDTH = 304;
const LABEL_BELOW_SHARE = 0.3;

export function rectOnScreen(tile: Tile, camera: Camera): RectBox {
  const { scale, room } = camera;
  const start = room?.axis === 'y' ? tile.y : tile.x;
  const shift = room && start >= room.from - 1 ? room.size : 0;
  return {
    left: camera.x + tile.x * scale + (room?.axis === 'x' ? shift : 0),
    top: camera.y + tile.y * scale + (room?.axis === 'y' ? shift : 0),
    width: tile.w * scale,
    height: tile.h * scale,
  };
}

/** The camera that shows `tile` exactly at `rect`. */
export function cameraAt(tile: Tile, rect: RectBox, room: Camera['room'] = null): Camera {
  const scale = rect.width / tile.w;
  return { scale, x: rect.left - tile.x * scale, y: rect.top - tile.y * scale, room };
}

/** Step up to one picture: as large as the screen allows, with a sliver of the wall still in view. */
export function standBefore(tile: Tile, viewport: Viewport, labelled: boolean): Camera {
  const beside = viewport.width >= LABEL_BESIDE_MIN_WIDTH;
  const right = labelled && beside ? LABEL_WIDTH : 0;
  const below = labelled && !beside ? Math.round(viewport.height * LABEL_BELOW_SHARE) : 0;
  const marginX = beside ? (labelled ? 40 : 84) : 10;
  const marginY = beside ? 40 : labelled ? 12 : 56;
  const scale = Math.min(
    (viewport.width - right - marginX * 2) / tile.w,
    (viewport.height - below - marginY * 2) / tile.h,
  );
  const width = tile.w * scale;
  const height = tile.h * scale;
  return cameraAt(
    tile,
    {
      left: (viewport.width - right - width) / 2,
      top: (viewport.height - below - height) / 2,
      width,
      height,
    },
    right > 0
      ? { axis: 'x', from: tile.x + tile.w, size: right }
      : below > 0
        ? { axis: 'y', from: tile.y + tile.h, size: below }
        : null,
  );
}

/**
 * The picture hanging next to `index` in one direction, or -1. Only pictures that overlap it on the other axis
 * count as next to it; at the edge of the wall left and right carry on in reading order.
 */
export function neighbourTowards(
  tiles: readonly Tile[],
  index: number,
  dx: -1 | 0 | 1,
  dy: -1 | 0 | 1,
): number {
  const here = tiles[index];
  if (!here) {
    return -1;
  }
  let best = -1;
  let shortest = Number.POSITIVE_INFINITY;
  for (const [i, tile] of tiles.entries()) {
    const offX = tile.x + tile.w / 2 - (here.x + here.w / 2);
    const offY = tile.y + tile.h / 2 - (here.y + here.h / 2);
    const ahead = offX * dx + offY * dy;
    const aside = Math.abs(dx ? offY : offX);
    const overlaps = aside < (dx ? here.h + tile.h : here.w + tile.w) / 2;
    const distance = ahead + aside * 2.2;
    if (i !== index && ahead > 1 && overlaps && distance < shortest) {
      best = i;
      shortest = distance;
    }
  }
  if (best < 0 && dx !== 0) {
    return index + dx < tiles.length ? index + dx : -1;
  }
  return best;
}
