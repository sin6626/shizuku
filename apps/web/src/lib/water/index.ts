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
/** A GPU that keeps taking the painter away is left alone after this many new ones, and the water stays one flat colour. */
const MAX_RESTARTS = 3;

/**
 * Starts moving water on `canvas`: WebGPU if the browser gives a device, else WebGL2, else one flat `deep` colour.
 * Which one it is lands in `canvas.dataset.renderer` once it is known. It draws at half size and at most 30 times a
 * second, rests while the page is hidden or the water is covered (the viewer is open, so the wall behind is `inert`,
 * or a view transition is running), and with `still` draws one frame (again when the look or the size changes) and no
 * more. When the GPU takes the device or the context away it builds the painter again. It never throws: a path that
 * fails warns and hands over to the next.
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
  let restarts = 0;
  let running = false;
  let time = STILL_AT;
  let last = 0;
  // Until the first frame is drawn, while the GPU has taken the painter away, and forever for the flat fallback, the
  // water is its deep colour. It is the canvas's holder that has it: a canvas whose context was lost paints itself
  // white over any colour of its own, so then the canvas is hidden and this shows.
  const holder = canvas.parentElement ?? canvas;
  const flat = () => {
    holder.style.background = toCss(look.deep);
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
  // Nobody sees the water while the wall behind the viewer is inert, and a view transition draws it as a picture
  const covered = () => {
    const { dataset } = document.documentElement;
    return dataset.turn !== undefined || dataset.themeTurn !== undefined || canvas.closest('[inert]') !== null;
  };
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    if (document.hidden || covered() || now - last < FRAME_MS - 1) {
      return;
    }
    time += (Math.min(now - last, 100) / 1000) * look.speed;
    last = now;
    paint();
  };

  const start = async () => {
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
    void chosen.lost.then(async () => {
      if (stopped || painter !== chosen) {
        return;
      }
      painter = null;
      canvas.style.visibility = 'hidden';
      await chosen.back;
      chosen.dispose();
      if (stopped) {
        return;
      }
      if (restarts >= MAX_RESTARTS) {
        console.warn('[water] the GPU keeps taking the water away; it stays one flat colour');
        canvas.dataset.renderer = 'none';
        return;
      }
      restarts += 1;
      await start();
      if (painter !== null) {
        canvas.style.visibility = '';
      }
    });
    // The first frame is drawn even when covered, so a page that arrives under a transition arrives with its water
    paint();
    if (running) {
      return;
    }
    running = true;
    if (still) {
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
  };
  void start();

  return {
    setLook(next) {
      look = next;
      flat();
      // Drawn now, not on the next frame: a covered water draws no frames, and the theme changes under the cover
      paint();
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
