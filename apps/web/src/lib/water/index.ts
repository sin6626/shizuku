import { toCss, type WaterLook } from './looks';
import { createWebGl2Painter, type Painter } from './webgl2';
import { createWebGpuPainter } from './webgpu';

export {
  WATER_LOOKS,
  brightest,
  toCss,
  toHex,
  type Rgb,
  type WaterKind,
  type WaterLook,
  type WaterTheme,
} from './looks';

export interface WaterHandle {
  /** Changes the look from the next frame (at once, for still water). */
  setLook(look: WaterLook): void;
  stop(): void;
}

/** The water is soft, so it is drawn at half the size it is shown at, and stretched. */
const RESOLUTION = 0.5;
const FRAME_MS = 1000 / 30;
/** Where the ripples stand when the water is still: the artboard's own still frame. */
const STILL_AT = 23;

/**
 * Starts moving water on `canvas`: WebGPU if the browser gives a device, else WebGL2, else one flat `deep` colour.
 * Which one it is lands in `canvas.dataset.renderer` once it is known. It draws at half size and at most 30 times a
 * second, rests while the page is hidden, and with `still` draws one frame (again when the look or the size
 * changes) and no more. It never throws: a path that fails warns and hands over to the next.
 */
export function startWater(
  canvas: HTMLCanvasElement,
  first: WaterLook,
  { still }: { readonly still: boolean },
): WaterHandle {
  let look = first;
  let painter: Painter | null = null;
  let stopped = false;
  let frame = 0;
  let observer: ResizeObserver | null = null;
  let time = STILL_AT;
  let last = 0;
  // Until the first frame is drawn (and forever for the flat fallback) the canvas is its deep colour
  const flat = () => {
    canvas.style.background = toCss(look.deep);
  };
  flat();

  const size = () => {
    const width = Math.max(1, Math.round(canvas.clientWidth * RESOLUTION));
    const height = Math.max(1, Math.round(canvas.clientHeight * RESOLUTION));
    // Setting the size clears the canvas, so only when it really changed
    const changed = canvas.width !== width || canvas.height !== height;
    if (changed) {
      canvas.width = width;
      canvas.height = height;
    }
    return changed;
  };
  const paint = () => {
    size();
    painter?.draw(look, time, canvas.width, canvas.height);
  };
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    if (document.hidden || now - last < FRAME_MS - 1) {
      return;
    }
    time += (Math.min(now - last, 100) / 1000) * look.speed;
    last = now;
    paint();
  };

  void (async () => {
    const chosen = (await createWebGpuPainter(canvas)) ?? createWebGl2Painter(canvas);
    if (stopped) {
      chosen?.dispose();
      return;
    }
    canvas.dataset.renderer = chosen?.name ?? 'none';
    painter = chosen;
    if (chosen === null) {
      return;
    }
    if (still) {
      paint();
      observer = new ResizeObserver(() => {
        if (size()) {
          paint();
        }
      });
      observer.observe(canvas);
    } else {
      last = performance.now();
      frame = requestAnimationFrame(loop);
    }
  })();

  return {
    setLook(next) {
      look = next;
      flat();
      if (still) {
        paint();
      }
    },
    stop() {
      stopped = true;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      painter?.dispose();
      painter = null;
    },
  };
}
