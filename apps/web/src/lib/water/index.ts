import { toCss, type FloorLook, type WaterLook } from './looks';
import { createReflections, type FloorWork } from './reflections';
import { CAUSTIC, FLOOR, packUniforms, type WaterProgram } from './shaders';
import { createWebGl2Painter, type Painter } from './webgl2';
import { createWebGpuPainter } from './webgpu';

export {
  FLOOR_LOOKS,
  WATER_LOOKS,
  brightest,
  toCss,
  toHex,
  type FloorLook,
  type Rgb,
  type WaterKind,
  type WaterLook,
  type WaterTheme,
} from './looks';
export type { FloorWork } from './reflections';
export { stirAfter, stillStir, type Stir } from './stir';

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

/** The drawing buffer's size for the canvas's box drawn at `scale`. */
const bufferSize = (canvas: HTMLCanvasElement, scale: number) =>
  [Math.max(1, Math.round(canvas.clientWidth * scale)), Math.max(1, Math.round(canvas.clientHeight * scale))] as const;

/** Sizes the drawing buffer to the canvas's box; true when it changed. Setting the size clears the canvas, so only then. */
function fit(canvas: HTMLCanvasElement, scale: number): boolean {
  const [width, height] = bufferSize(canvas, scale);
  const changed = canvas.width !== width || canvas.height !== height;
  if (changed) {
    canvas.width = width;
    canvas.height = height;
  }
  return changed;
}

/** Nobody sees the water while the page behind the viewer is inert, and a view transition draws it as a picture. */
function covered(canvas: HTMLCanvasElement): boolean {
  const { dataset } = document.documentElement;
  return dataset.turn !== undefined || dataset.themeTurn !== undefined || canvas.closest('[inert]') !== null;
}

/**
 * The painter of `program` on `canvas`: WebGPU if the browser gives a device, else WebGL2, else none. Which one it is
 * lands in `canvas.dataset.renderer` once it is known. When the GPU takes the device or the context away, the canvas
 * is hidden (a canvas whose context was lost paints itself white over any colour of its own, so its holder's flat
 * colour shows instead) and a painter is built again, at most MAX_RESTARTS times. `ready` is called each time a new
 * painter can draw. Nothing here throws: a path that fails warns and hands over to the next.
 */
function claimPainter(canvas: HTMLCanvasElement, program: WaterProgram, ready: () => void) {
  let painter: Painter | null = null;
  let stopped = false;
  let restarts = 0;
  const start = async () => {
    const chosen = (await createWebGpuPainter(canvas, program)) ?? createWebGl2Painter(canvas, program);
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
    ready();
  };
  void start();
  return {
    current: () => painter,
    stop() {
      stopped = true;
      painter?.dispose();
      painter = null;
    },
  };
}

/**
 * Starts moving water on `canvas` (behind the wall, or the viewer's): caustic light drawn at half size and at most 30
 * times a second. It rests while the page is hidden or the water is covered (the viewer is open, so the wall behind is
 * `inert`, or a view transition is running), and with `still` draws one frame (again when the look or the size
 * changes) and no more. Until the first frame, while the GPU has taken the painter away, and forever for the flat
 * fallback, the water is its deep colour, which its holder carries.
 */
export function startWater(
  canvas: HTMLCanvasElement,
  first: WaterLook,
  { still }: { readonly still: boolean },
): WaterHandle {
  let look = first;
  let frame = 0;
  let observer: ResizeObserver | null = null;
  let running = false;
  let time = STILL_AT;
  let last = 0;
  const holder = canvas.parentElement ?? canvas;
  const flat = () => {
    holder.style.background = toCss(look.deep);
  };
  flat();

  const paint = () => {
    fit(canvas, RESOLUTION);
    const { width, height } = canvas;
    painter
      .current()
      ?.draw(
        packUniforms(CAUSTIC, {
          res: [width, height],
          t: time,
          bright: look.bright,
          deep: look.deep,
          scale: look.scale,
          shallow: look.shallow,
        }),
        width,
        height,
      );
  };
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    if (document.hidden || covered(canvas) || now - last < FRAME_MS - 1) {
      return;
    }
    time += (Math.min(now - last, 100) / 1000) * look.speed;
    last = now;
    paint();
  };
  const painter = claimPainter(canvas, CAUSTIC, () => {
    // The first frame is drawn even when covered, so a page that arrives under a transition arrives with its water
    paint();
    if (running) {
      return;
    }
    running = true;
    if (still) {
      observer = new ResizeObserver(() => {
        if (fit(canvas, RESOLUTION)) {
          paint();
        }
      });
      observer.observe(canvas);
    } else {
      last = performance.now();
      frame = requestAnimationFrame(loop);
    }
  });

  return {
    setLook(next) {
      look = next;
      flat();
      // Drawn now, not on the next frame: a covered water draws no frames, and the theme changes under the cover
      paint();
    },
    stop() {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      painter.stop();
    },
  };
}

/** What the hall tells its floor every frame. */
export interface FloorState {
  /** How far the hall has walked, in CSS px. */
  readonly scroll: number;
  /** How hard it is being walked, 0 (still) to 1 (stirAfter). */
  readonly stir: number;
  /** Changes whenever the works moved without a walk: more pictures, a new size. */
  readonly layout: number;
  /** Where the works stand on screen now (left in viewport px); asked only when the reflections are drawn again. */
  works(): readonly FloorWork[];
}

export interface FloorHandle {
  setLook(look: FloorLook): void;
  /** One display frame of the hall, after the hall has moved for it. */
  frame(now: number, state: FloorState): void;
  /** The thumbnails of the works on the wall now: every other picture is let go of (Reflections.keep). */
  keep(hung: ReadonlySet<string>): void;
  stop(): void;
}

/** The floor is a band, drawn at its CSS size: its reflections and glints are finer than the wall's water. */
const FLOOR_RESOLUTION = 1;
/** A floor lower than this (a phone's 40px) has no room for reflections, and keeps only its water. */
const REFLECTING_FLOOR = 64;

/**
 * Starts the hall's floor on `canvas` (shaders.ts FLOOR). It has no clock of its own: the hall calls `frame` once per
 * display frame, after its walk has set the scroll, so the floor and the works it reflects are drawn for the same
 * frame. The floor draws every frame while the hall moves, it is stirred, or its works or size changed; at most 30 a
 * second while the water only drifts; nothing while the page is hidden or the floor covered. With `still` it never
 * drifts or stirs and draws only when the hall moved, its works changed or its size did. The reflections are drawn
 * again only when the hall moved, its works changed or a picture arrived; a thumbnail the GPU may not read is handed
 * to `refused` instead, and nothing more is said once the floor is stopped.
 */
export function startFloor(
  canvas: HTMLCanvasElement,
  first: FloorLook,
  {
    still,
    refused,
  }: {
    readonly still: boolean;
    /** A work's thumbnail the GPU may not read (its host answered without CORS); told once per thumbnail. */
    readonly refused: (src: string) => void;
  },
): FloorHandle {
  let look = first;
  let t = STILL_AT;
  let rt = 0;
  let last = 0;
  let lastDrawn = -Infinity;
  let drawnStir = 0;
  let latest: FloorState | null = null;
  let arrivals = 0;
  let painted = { scroll: Number.NaN, layout: Number.NaN, arrivals: -1 };
  // A picture that lands is drawn in on the next frame; still water has none coming, so it is drawn in at once
  const reflections = createReflections(() => {
    arrivals += 1;
    if (still && latest !== null && !document.hidden && !covered(canvas)) {
      paint(latest, 0);
    }
  }, refused);
  const holder = canvas.parentElement ?? canvas;
  const flat = () => {
    holder.style.background = toCss(look.top);
  };
  flat();

  const moved = (state: FloorState) =>
    state.scroll !== painted.scroll || state.layout !== painted.layout || arrivals !== painted.arrivals;
  const resized = () => {
    const [width, height] = bufferSize(canvas, FLOOR_RESOLUTION);
    return canvas.width !== width || canvas.height !== height;
  };
  const paint = (state: FloorState, stir: number) => {
    const current = painter.current();
    if (current === null) {
      return;
    }
    fit(canvas, FLOOR_RESOLUTION);
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    if (moved(state)) {
      const left = canvas.getBoundingClientRect().left;
      const works = height >= REFLECTING_FLOOR ? state.works().map((work) => ({ ...work, left: work.left - left })) : [];
      reflections.paint(works, width, height);
      painted = { scroll: state.scroll, layout: state.layout, arrivals };
    }
    current.draw(
      packUniforms(FLOOR, {
        res: [canvas.width, canvas.height],
        px: canvas.width / width,
        scroll: state.scroll,
        t,
        rt,
        stir,
        mirror: look.mirror,
        top: look.top,
        fade: look.fade,
        deep: look.deep,
        shallow: look.shallow,
        glint: look.glint,
        tint: look.tint,
        stripSize: [width, height],
      }),
      canvas.width,
      canvas.height,
      reflections,
    );
    drawnStir = stir;
  };
  const painter = claimPainter(canvas, FLOOR, () => {
    if (latest !== null) {
      paint(latest, still ? 0 : latest.stir);
    }
  });

  return {
    setLook(next) {
      look = next;
      flat();
      // Drawn now: the theme changes under the cover of its rise, when the floor draws no frames
      if (latest !== null) {
        paint(latest, still ? 0 : latest.stir);
      }
    },
    frame(now, state) {
      latest = state;
      const dt = last === 0 ? 0 : Math.min(now - last, 100) / 1000;
      last = now;
      if (painter.current() === null || document.hidden || covered(canvas)) {
        return;
      }
      const changed = moved(state) || resized();
      if (still) {
        if (changed) {
          paint(state, 0);
        }
        return;
      }
      // The water's own drift, and the ripples' clock, which runs faster the harder the hall is walked
      t += dt * (look.speed + 0.7 * state.stir);
      rt += dt * (0.6 + 3 * state.stir);
      if (!changed && state.stir === 0 && drawnStir === 0 && now - lastDrawn < FRAME_MS - 1) {
        return;
      }
      lastDrawn = now;
      paint(state, state.stir);
    },
    keep(hung) {
      reflections.keep(hung);
    },
    stop() {
      painter.stop();
      reflections.dispose();
    },
  };
}
