import type { StripImage } from './webgl2';

/** A work on the hall's wall as the floor sees it: its thumbnail, and where it stands in CSS px (left from the floor's edge). */
export interface FloorWork {
  readonly src: string;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

/** The strip is soft anyway (the shader blurs it), so it is drawn at half the floor's size. */
const SCALE = 0.5;
/** A reflection is its work flipped from the horizon down and squashed to this share of its height. */
const SQUASH = 0.42;

export interface Reflections extends StripImage {
  /** Draws the works on screen into the strip again, `width` × `height` CSS px; a new version every time. */
  paint(works: readonly FloorWork[], width: number, height: number): void;
  /**
   * Lets go of every picture whose thumbnail is not in `hung` (the works left the wall: a filter, another collection),
   * refused ones included, so a work that comes back is asked for again; one still on its way says nothing.
   */
  keep(hung: ReadonlySet<string>): void;
  /** Lets go of every picture; one still on its way says nothing when it lands or fails. */
  dispose(): void;
}

/**
 * The works' reflections as one drawing the floor's shader samples. Each thumbnail is asked for again by its own
 * off-screen picture with `crossOrigin = 'anonymous'`, so the GPU may read it: the public bucket answers that with
 * CORS, and the wall loads its public pictures the same way (lib/public-image.ts), so the browser's cached copy serves
 * both. A picture host that
 * does not answer CORS (a bucket whose CORS rule leaves out this site's origin) gives an error here: that work gets no
 * reflection in the strip, and `refused` is told its thumbnail once, so the hall can hang a plain one for it instead.
 * The work itself, drawn by its own `<img>`, is never touched. `arrived` is told when a picture lands, so the strip
 * can be drawn again.
 */
export function createReflections(arrived: () => void, refused: (src: string) => void): Reflections {
  const source = document.createElement('canvas');
  source.width = 1;
  source.height = 1;
  const drawing = source.getContext('2d');
  const pictures = new Map<string, HTMLImageElement | 'failed'>();
  let version = 0;

  const picture = (src: string) => {
    const known = pictures.get(src);
    if (known !== undefined) {
      return known === 'failed' || !known.complete || known.naturalWidth === 0 ? null : known;
    }
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.decoding = 'async';
    image.onload = arrived;
    image.onerror = () => {
      pictures.set(src, 'failed');
      refused(src);
    };
    image.src = src;
    pictures.set(src, image);
    return null;
  };

  return {
    source,
    get version() {
      return version;
    },
    paint(works, width, height) {
      version += 1;
      const w = Math.max(1, Math.round(width * SCALE));
      const h = Math.max(1, Math.round(height * SCALE));
      if (source.width !== w || source.height !== h) {
        source.width = w;
        source.height = h;
      }
      if (drawing === null) {
        return;
      }
      drawing.setTransform(1, 0, 0, 1, 0, 0);
      drawing.clearRect(0, 0, w, h);
      // Pictures are fetched a screen ahead on either side and let go of beyond that, so a long hall holds only a few
      const near = new Set<string>();
      for (const work of works) {
        if (work.left + work.width < -width || work.left > 2 * width) {
          continue;
        }
        near.add(work.src);
        const image = picture(work.src);
        if (image !== null && work.left + work.width >= 0 && work.left <= width) {
          drawing.setTransform(SCALE, 0, 0, -SCALE * SQUASH, work.left * SCALE, 0);
          drawing.drawImage(image, 0, -work.height, work.width, work.height);
        }
      }
      for (const [src, known] of pictures) {
        if (known !== 'failed' && !near.has(src)) {
          known.onload = null;
          known.onerror = null;
          pictures.delete(src);
        }
      }
    },
    keep(hung) {
      for (const [src, known] of pictures) {
        if (!hung.has(src)) {
          if (known !== 'failed') {
            known.onload = null;
            known.onerror = null;
          }
          pictures.delete(src);
        }
      }
    },
    dispose() {
      for (const known of pictures.values()) {
        if (known !== 'failed') {
          known.onload = null;
          known.onerror = null;
        }
      }
      pictures.clear();
    },
  };
}
