import { afterEach, describe, expect, it, vi } from 'vitest';

import { FLOOR_LOOKS, startFloor, stillStir, stirAfter, type FloorState, type Stir } from '../lib/water';
import { createReflections } from '../lib/water/reflections';
import { FLOOR } from '../lib/water/shaders';

/** A picture that lands or is refused when the test says so. */
class FakeImage {
  static all: FakeImage[] = [];
  crossOrigin: string | null = null;
  decoding = '';
  complete = false;
  naturalWidth = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  src = '';
  constructor() {
    FakeImage.all.push(this);
  }
  land() {
    this.complete = true;
    this.naturalWidth = 640;
    this.onload?.();
  }
  refuse() {
    this.complete = true;
    this.onerror?.();
  }
}

/** The page the floor lives in: its canvas, the strip's 2D canvas, a WebGPU device and a WebGL2 context to choose from. */
function floorPage({ gl = false } = {}) {
  FakeImage.all = [];
  const drawn: string[] = [];
  const strip = {
    width: 0,
    height: 0,
    getContext: () => ({
      setTransform() {},
      clearRect() {
        drawn.length = 0;
      },
      drawImage(image: FakeImage) {
        drawn.push(image.src);
      },
    }),
  };
  const gpu = { buffers: [] as Float32Array[], uploads: 0, submits: 0, textures: [] as Array<readonly number[]>, refused: '' };
  const pass = { setPipeline() {}, setBindGroup() {}, draw() {}, end() {} };
  const device = {
    lost: new Promise(() => {}),
    queue: {
      writeBuffer(_buffer: unknown, _offset: number, data: Float32Array) {
        gpu.buffers.push(data);
      },
      copyExternalImageToTexture() {
        gpu.uploads += 1;
      },
      submit() {
        gpu.submits += 1;
      },
    },
    createShaderModule: () => ({}),
    createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBuffer: () => ({}),
    createTexture: ({ size }: { size: readonly [number, number] }) => {
      gpu.textures.push(size);
      return { width: size[0], height: size[1], createView: () => ({}), destroy() {} };
    },
    createSampler: () => ({}),
    // As WebGPU validates it: the floor's shader reads the uniforms, the strip and its sampler, so a group gives all three
    createBindGroup: ({ entries }: { entries: readonly unknown[] }) => {
      if (entries.length !== 3) {
        gpu.refused = `Number of entries (${entries.length}) did not match the expected number of entries (3)`;
      }
      return {};
    },
    createCommandEncoder: () => ({ beginRenderPass: () => pass, finish: () => ({}) }),
    pushErrorScope() {},
    popErrorScope: async () => (gpu.refused ? { message: gpu.refused } : null),
    destroy() {},
  };
  const webgl = { uniforms: new Map<string, number[]>(), uploads: [] as unknown[], draws: 0 };
  const glContext = {
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    createProgram: () => ({}),
    attachShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    useProgram() {},
    bindBuffer() {},
    createBuffer: () => ({}),
    bufferData() {},
    getAttribLocation: () => 0,
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    getUniformLocation: (_program: unknown, name: string) => name,
    activeTexture() {},
    bindTexture() {},
    createTexture: () => ({}),
    texParameteri() {},
    pixelStorei() {},
    uniform1i() {},
    texImage2D(...args: unknown[]) {
      webgl.uploads.push(args.at(-1));
    },
    viewport() {},
    uniform1f: (name: string, v: number) => webgl.uniforms.set(name, [v]),
    uniform2fv: (name: string, v: Float32Array) => webgl.uniforms.set(name, [...v]),
    uniform3fv: (name: string, v: Float32Array) => webgl.uniforms.set(name, [...v]),
    drawArrays() {
      webgl.draws += 1;
    },
    getExtension: () => null,
  };
  const dataset: Record<string, string> = {};
  const canvas = {
    clientWidth: 1440,
    clientHeight: 96,
    width: 0,
    height: 0,
    dataset: {} as Record<string, string>,
    style: {} as Record<string, string>,
    parentElement: { style: {} as Record<string, string> },
    covered: false,
    closest(selector: string) {
      return selector === '[inert]' && this.covered ? {} : null;
    },
    getBoundingClientRect: () => ({ left: 0 }),
    addEventListener() {},
    removeEventListener() {},
    getContext: (kind: string) =>
      kind === 'webgpu' && !gl
        ? { configure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) }
        : kind === 'webgl2' && gl
          ? glContext
          : null,
  };
  vi.stubGlobal('document', { hidden: false, documentElement: { dataset }, createElement: () => strip });
  vi.stubGlobal('Image', FakeImage);
  vi.stubGlobal(
    'navigator',
    gl ? {} : { gpu: { requestAdapter: async () => ({ requestDevice: async () => device }), getPreferredCanvasFormat: () => 'bgra8unorm' } },
  );
  return { canvas: canvas as unknown as HTMLCanvasElement, fake: canvas, strip, drawn, gpu, webgl };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const WORKS = [
  { src: 'https://media.example/a.webp', left: 120, width: 420, height: 560 },
  { src: 'https://media.example/b.webp', left: 700, width: 600, height: 400 },
  { src: 'https://media.example/far.webp', left: 5000, width: 600, height: 400 },
];
const at = (scroll: number, stir = 0, layout = 0): FloorState => ({
  scroll,
  stir,
  layout,
  works: () => WORKS.map((work) => ({ ...work, left: work.left - scroll })),
});
/** Where `scroll` and `stir` sit in the packed uniforms (shaders.ts FLOOR's layout). */
const offsetOf = (name: string) => {
  let offset = 0;
  for (const [field, size] of FLOOR.layout) {
    if (field === name) {
      return offset;
    }
    offset += size;
  }
  throw new Error(name);
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('how hard the hall is walked', () => {
  /** Walks at `speed` px/ms for `ms`, one 16ms frame at a time, from `walk`. */
  const walkFor = (walk: Stir, speed: number, ms: number) => {
    let next = walk;
    for (let t = 0; t < ms; t += 16) {
      next = stirAfter(next, next.scroll + speed * 16, next.at + 16);
    }
    return next;
  };

  it('stirs the water by 1 − e^(−|v|/1.1) of the speed, whichever way the hall goes', () => {
    const start = { ...stillStir(0), at: 1000 };
    expect(walkFor(start, 1.1, 2000).stir).toBeCloseTo(1 - Math.exp(-1), 2);
    expect(walkFor(start, -1.1, 2000).stir).toBeCloseTo(1 - Math.exp(-1), 2);
    expect(walkFor(start, 0.2, 2000).stir).toBeLessThan(0.2);
    expect(walkFor(start, 4, 2000).stir).toBeGreaterThan(0.95);
  });

  it('wakes within a few frames and settles over about a second once the hall stops', () => {
    const start = { ...stillStir(0), at: 1000 };
    expect(walkFor(start, 2, 250).stir).toBeGreaterThan(0.6);
    const walking = walkFor(start, 2, 2000);
    expect(walkFor(walking, 0, 500).stir).toBeGreaterThan(0.25);
    expect(walkFor(walking, 0, 1200).stir).toBeLessThan(0.15);
    expect(walkFor(walking, 0, 1600).stir).toBeLessThan(0.05);
    expect(walkFor(walking, 0, 4000).stir).toBe(0);
  });
});

describe("the works' reflections", () => {
  it('fetch each thumbnail again with CORS, and a host that refuses only loses that reflection', () => {
    const page = floorPage();
    const reflections = createReflections(() => {}, () => {});
    reflections.paint(WORKS, 1440, 96);
    const [a, b] = FakeImage.all;
    expect(FakeImage.all.map((image) => image.crossOrigin)).toEqual(['anonymous', 'anonymous']);
    // The far work is more than a screen away: not fetched yet
    expect(FakeImage.all.map((image) => image.src)).toEqual([WORKS[0]!.src, WORKS[1]!.src]);

    a!.land();
    b!.refuse();
    expect(() => reflections.paint(WORKS, 1440, 96)).not.toThrow();
    expect(page.drawn).toEqual([WORKS[0]!.src]);
    // Half the floor's size, a new version each time
    expect([page.strip.width, page.strip.height]).toEqual([720, 48]);
    const version = reflections.version;
    reflections.paint(WORKS, 1440, 96);
    expect(reflections.version).toBe(version + 1);
    // A refused picture is not asked for again
    expect(FakeImage.all).toHaveLength(2);
  });

  it('says nothing of a picture that lands, so a work is never reflected twice', () => {
    floorPage();
    const refused = vi.fn();
    const reflections = createReflections(() => {}, refused);
    reflections.paint(WORKS, 1440, 96);
    FakeImage.all.forEach((image) => image.land());
    reflections.paint(WORKS, 1440, 96);
    expect(refused).not.toHaveBeenCalled();
  });

  it('tells which thumbnail its host refused, once, and only that one', () => {
    floorPage();
    const refused = vi.fn();
    const reflections = createReflections(() => {}, refused);
    reflections.paint(WORKS, 1440, 96);
    const [a, b] = FakeImage.all;
    a!.land();
    b!.refuse();
    reflections.paint(WORKS, 1440, 96);
    reflections.paint(WORKS, 1440, 96);
    expect(refused.mock.calls).toEqual([[WORKS[1]!.src]]);
  });

  it('says nothing of a picture that lands or fails after it was let go of', () => {
    floorPage();
    const arrived = vi.fn();
    const refused = vi.fn();
    const reflections = createReflections(arrived, refused);
    reflections.paint(WORKS, 1440, 96);
    const [a, b] = FakeImage.all;
    reflections.dispose();
    a!.land();
    b!.refuse();
    expect(arrived).not.toHaveBeenCalled();
    expect(refused).not.toHaveBeenCalled();
  });

  it('lets go of the pictures of works the hall has walked away from', () => {
    floorPage();
    const reflections = createReflections(() => {}, () => {});
    reflections.paint(WORKS, 1440, 96);
    reflections.paint(
      WORKS.map((work) => ({ ...work, left: work.left - 4400 })),
      1440,
      96,
    );
    reflections.paint(WORKS, 1440, 96);
    // The first two were let go and asked for again; the far one was asked for while it was near
    expect(FakeImage.all.map((image) => image.src.split('/').at(-1))).toEqual(['a.webp', 'b.webp', 'far.webp', 'a.webp', 'b.webp']);
  });
});

describe("the hall's floor", () => {
  it('draws every frame while the hall moves, at most 30 a second while it rests, and none while covered', async () => {
    const page = floorPage();
    const floor = startFloor(page.canvas, FLOOR_LOOKS.dark, { still: false, refused: () => {} });
    await settle();
    expect(page.canvas.dataset.renderer).toBe('webgpu');

    let now = 1000;
    const frames = (count: number, state: (i: number) => FloorState) => {
      const before = page.gpu.submits;
      for (let i = 0; i < count; i += 1) {
        now += 1000 / 60;
        floor.frame(now, state(i));
      }
      return page.gpu.submits - before;
    };
    // Walking: every frame, with the scroll and the stir the hall gave
    expect(frames(30, (i) => at(i * 20, 0.8))).toBe(30);
    const last = page.gpu.buffers.at(-1)!;
    expect(last[offsetOf('scroll')]).toBe(29 * 20);
    expect(last[offsetOf('stir')]).toBeCloseTo(0.8);
    expect(page.gpu.uploads).toBe(30);
    // Resting: about every other 60Hz frame, and the reflections are not uploaded again
    const uploads = page.gpu.uploads;
    expect(frames(60, () => at(580))).toBeGreaterThanOrEqual(28);
    expect(page.gpu.submits).toBeLessThan(30 + 32);
    expect(page.gpu.uploads).toBe(uploads);

    page.fake.covered = true;
    expect(frames(20, (i) => at(580 + i, 0.5))).toBe(0);
    page.fake.covered = false;
    expect(frames(1, () => at(600, 0.5))).toBe(1);
    floor.stop();
  });

  it('draws a picture in once it lands, and the strip goes to the GPU at the strip\'s own size', async () => {
    const page = floorPage();
    const floor = startFloor(page.canvas, FLOOR_LOOKS.light, { still: false, refused: () => {} });
    await settle();
    floor.frame(1000, at(0));
    expect(page.drawn).toEqual([]);
    FakeImage.all[0]!.land();
    floor.frame(1016, at(0));
    expect(page.drawn).toEqual([WORKS[0]!.src]);
    expect(page.gpu.textures.at(-1)).toEqual([720, 48]);
    floor.stop();
  });

  it('hands a refused thumbnail to the hall while it runs, and nothing once it is stopped', async () => {
    const page = floorPage();
    const refused = vi.fn();
    const floor = startFloor(page.canvas, FLOOR_LOOKS.dark, { still: false, refused });
    await settle();
    floor.frame(1000, at(0));
    const [a, b] = FakeImage.all;
    a!.refuse();
    expect(refused.mock.calls).toEqual([[WORKS[0]!.src]]);
    floor.stop();
    b!.refuse();
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it('asks again for a refused thumbnail whose work left the wall and came back, and forgets the ones in flight', async () => {
    const page = floorPage();
    const refused = vi.fn();
    const floor = startFloor(page.canvas, FLOOR_LOOKS.dark, { still: false, refused });
    await settle();
    floor.frame(1000, at(0));
    const [a, b] = FakeImage.all;
    b!.refuse();
    expect(refused.mock.calls).toEqual([[WORKS[1]!.src]]);

    // A filter leaves neither work on the wall: the refused one is forgotten, the one still on its way says nothing
    floor.keep(new Set([WORKS[2]!.src]));
    a!.refuse();
    expect(refused).toHaveBeenCalledTimes(1);

    // Back to the whole wall: both are asked for again, and the host refuses the same one again
    floor.frame(1016, at(0, 0, 1));
    expect(FakeImage.all.slice(2).map((image) => image.src)).toEqual([WORKS[0]!.src, WORKS[1]!.src]);
    FakeImage.all[3]!.refuse();
    expect(refused.mock.calls).toEqual([[WORKS[1]!.src], [WORKS[1]!.src]]);
    floor.stop();
  });

  it('keeps a phone\'s low floor free of reflections', async () => {
    const page = floorPage();
    page.fake.clientHeight = 40;
    const floor = startFloor(page.canvas, FLOOR_LOOKS.light, { still: false, refused: () => {} });
    await settle();
    floor.frame(1000, at(0));
    expect(FakeImage.all).toHaveLength(0);
    floor.stop();
  });

  it('with reduced motion draws once for each move and never stirs', async () => {
    const page = floorPage();
    const floor = startFloor(page.canvas, FLOOR_LOOKS.dark, { still: true, refused: () => {} });
    await settle();
    floor.frame(1000, at(0, 0.9));
    floor.frame(1016, at(0, 0.9));
    floor.frame(1032, at(0, 0.9));
    expect(page.gpu.submits).toBe(1);
    expect(page.gpu.buffers.at(-1)![offsetOf('stir')]).toBe(0);
    floor.frame(1048, at(300, 0.9));
    expect(page.gpu.submits).toBe(2);
    // A theme change is drawn at once
    floor.setLook(FLOOR_LOOKS.light);
    expect(page.gpu.submits).toBe(3);
    floor.stop();
  });

  it('draws the same floor with WebGL2 when there is no WebGPU', async () => {
    const page = floorPage({ gl: true });
    const floor = startFloor(page.canvas, FLOOR_LOOKS.dark, { still: false, refused: () => {} });
    await settle();
    expect(page.canvas.dataset.renderer).toBe('webgl2');
    FakeImage.all.forEach((image) => image.land());
    floor.frame(1000, at(240, 0.6));
    FakeImage.all.forEach((image) => image.land());
    floor.frame(1016, at(250, 0.6));
    expect(page.webgl.draws).toBe(2);
    // Every uniform of the layout is set, with the hall's scroll and stir
    const named = FLOOR.layout.filter(([name]) => !name.startsWith('_')).map(([name]) => name);
    expect([...page.webgl.uniforms.keys()].sort()).toEqual([...named].sort());
    expect(page.webgl.uniforms.get('scroll')).toEqual([250]);
    expect(page.webgl.uniforms.get('stir')![0]).toBeCloseTo(0.6);
    // The clear pixel first, then the strip each time it was drawn again
    expect(page.webgl.uploads.at(-1)).toBe(page.strip);
    expect(page.webgl.uploads.filter((upload) => upload === page.strip)).toHaveLength(2);
    floor.stop();
  });
});
