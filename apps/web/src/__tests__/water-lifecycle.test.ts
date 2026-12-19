import { afterEach, describe, expect, it, vi } from 'vitest';

import { WATER_LOOKS, startWater } from '../lib/water';

type Lost = { reason: string; message: string };

/** A WebGPU that hands out devices one at a time, each of which can be taken away by the test. */
function fakeGpu() {
  const devices: Array<{ submits: number; destroyed: boolean; lose: (reason: string) => void }> = [];
  const requestDevice = vi.fn(async () => {
    let lose: (info: Lost) => void = () => {};
    const lost = new Promise<Lost>((resolve) => {
      lose = resolve;
    });
    const record = {
      submits: 0,
      destroyed: false,
      lose: (reason: string) => lose({ reason, message: reason }),
    };
    devices.push(record);
    const pass = { setPipeline() {}, setBindGroup() {}, draw() {}, end() {} };
    return {
      lost,
      queue: {
        writeBuffer() {},
        submit() {
          record.submits += 1;
        },
      },
      createShaderModule: () => ({}),
      createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createBuffer: () => ({}),
      createBindGroup: () => ({}),
      createCommandEncoder: () => ({ beginRenderPass: () => pass, finish: () => ({}) }),
      pushErrorScope() {},
      popErrorScope: async () => null,
      destroy() {
        record.destroyed = true;
        lose({ reason: 'destroyed', message: 'destroyed' });
      },
    };
  });
  return { devices, requestDevice, gpu: { requestAdapter: async () => ({ requestDevice }), getPreferredCanvasFormat: () => 'bgra8unorm' } };
}

function fakePage() {
  const frames: Array<(now: number) => void> = [];
  const dataset: Record<string, string> = {};
  const canvas = {
    clientWidth: 400,
    clientHeight: 200,
    width: 0,
    height: 0,
    dataset: {} as Record<string, string>,
    style: {} as Record<string, string>,
    covered: false,
    closest(selector: string) {
      return selector === '[inert]' && this.covered ? {} : null;
    },
    getContext: (kind: string) =>
      kind === 'webgpu' ? { configure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) } : null,
  };
  const document = { hidden: false, documentElement: { dataset } };
  vi.stubGlobal('document', document);
  vi.stubGlobal('requestAnimationFrame', (cb: (now: number) => void) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  let now = performance.now();
  return {
    canvas: canvas as unknown as HTMLCanvasElement,
    fake: canvas,
    dataset,
    /**
     * One display frame, 40ms after the last and after the real clock (slower than the water's own 30 a second, so it
     * always draws; the renderer stamps its start on the real clock, which a slow machine moves on while it starts)
     */
    tick() {
      now = Math.max(now, performance.now()) + 40;
      for (const cb of frames.splice(0)) {
        cb(now);
      }
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const look = WATER_LOOKS.wall.light;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the water behind the wall', () => {
  it('rests while the wall is covered and goes on when it is not', async () => {
    const page = fakePage();
    const { devices, gpu } = fakeGpu();
    vi.stubGlobal('navigator', { gpu });
    const water = startWater(page.canvas, look, { still: false });
    await settle();
    page.tick();
    const drawn = devices[0]!.submits;
    expect(drawn).toBeGreaterThanOrEqual(2);

    // The viewer is open: the wall behind it is inert
    page.fake.covered = true;
    page.tick();
    page.tick();
    expect(devices[0]!.submits).toBe(drawn);
    page.fake.covered = false;

    // A page turn and a theme rise each cover it too
    for (const turn of ['turn', 'themeTurn']) {
      page.dataset[turn] = '';
      page.tick();
      expect(devices[0]!.submits, turn).toBe(drawn);
      delete page.dataset[turn];
    }
    page.tick();
    expect(devices[0]!.submits).toBeGreaterThan(drawn);
    water.stop();
  });

  it('draws a new look at once even while covered, so the theme changes under the cover', async () => {
    const page = fakePage();
    const { devices, gpu } = fakeGpu();
    vi.stubGlobal('navigator', { gpu });
    const water = startWater(page.canvas, look, { still: false });
    await settle();
    page.dataset.themeTurn = '';
    const before = devices[0]!.submits;
    water.setLook(WATER_LOOKS.wall.dark);
    expect(devices[0]!.submits).toBe(before + 1);
    water.stop();
  });

  it('asks for a new device when the GPU takes its device away, and draws on it', async () => {
    const page = fakePage();
    const { devices, gpu, requestDevice } = fakeGpu();
    vi.stubGlobal('navigator', { gpu });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const water = startWater(page.canvas, look, { still: false });
    await settle();
    expect(requestDevice).toHaveBeenCalledTimes(1);

    devices[0]!.lose('unknown');
    await settle();
    expect(requestDevice).toHaveBeenCalledTimes(2);
    page.tick();
    expect(devices[1]!.submits).toBeGreaterThan(0);
    expect(page.canvas.dataset.renderer).toBe('webgpu');
    // Hidden while the device was gone, shown again on the new one
    expect(page.fake.style.visibility).toBe('');

    // Stopping destroys the device, which is not a loss and asks for nothing new
    water.stop();
    await settle();
    expect(requestDevice).toHaveBeenCalledTimes(2);
  });

  it('gives up after a few losses and stays one flat colour instead of freezing or going black', async () => {
    const page = fakePage();
    const { devices, gpu, requestDevice } = fakeGpu();
    vi.stubGlobal('navigator', { gpu });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const water = startWater(page.canvas, look, { still: false });
    for (let i = 0; i < 6; i += 1) {
      await settle();
      devices.at(-1)!.lose('unknown');
    }
    await settle();
    expect(requestDevice).toHaveBeenCalledTimes(4);
    expect(page.canvas.dataset.renderer).toBe('none');
    expect(page.fake.style.background).toMatch(/^rgb\(/);
    expect(page.fake.style.visibility).toBe('hidden');
    water.stop();
  });
});
