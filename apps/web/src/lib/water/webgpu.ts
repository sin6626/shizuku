import { WGSL } from './shaders';
import type { Painter } from './webgl2';

/* The parts of WebGPU the water uses. The platform types are not part of this project's TypeScript, and a handful of
   structural ones is all the water needs. */
interface GpuBuffer {}
interface GpuDevice {
  readonly queue: {
    writeBuffer(buffer: GpuBuffer, offset: number, data: Float32Array): void;
    submit(commands: readonly unknown[]): void;
  };
  createShaderModule(descriptor: { code: string }): unknown;
  createRenderPipeline(descriptor: unknown): { getBindGroupLayout(index: number): unknown };
  createBuffer(descriptor: { size: number; usage: number }): GpuBuffer;
  createBindGroup(descriptor: unknown): unknown;
  createCommandEncoder(): {
    beginRenderPass(descriptor: unknown): {
      setPipeline(pipeline: unknown): void;
      setBindGroup(index: number, group: unknown): void;
      draw(vertices: number): void;
      end(): void;
    };
    finish(): unknown;
  };
  readonly lost: Promise<{ readonly reason: string; readonly message: string }>;
  pushErrorScope(filter: 'validation'): void;
  popErrorScope(): Promise<{ message: string } | null>;
  destroy(): void;
}
interface GpuCanvasContext {
  configure(configuration: { device: GpuDevice; format: string; alphaMode: 'opaque' }): void;
  getCurrentTexture(): { createView(): unknown };
}
interface Gpu {
  requestAdapter(): Promise<{ requestDevice(): Promise<GpuDevice> } | null>;
  getPreferredCanvasFormat(): string;
}

const BUFFER_USAGE_COPY_DST = 0x08;
const BUFFER_USAGE_UNIFORM = 0x40;

/**
 * The WebGPU way, or null when the browser has none or the adapter, device or shader is refused (the reason is
 * warned, and the caller falls through to WebGL2). Everything that can fail is done before the canvas is given a
 * WebGPU context, because a canvas that has one can no longer be drawn with WebGL.
 */
export async function createWebGpuPainter(canvas: HTMLCanvasElement): Promise<Painter | null> {
  const gpu = (navigator as unknown as { gpu?: Gpu }).gpu;
  if (gpu === undefined) {
    return null;
  }
  let device: GpuDevice | null = null;
  try {
    const adapter = await gpu.requestAdapter();
    if (adapter === null) {
      return null;
    }
    device = await adapter.requestDevice();
    const format = gpu.getPreferredCanvasFormat();
    device.pushErrorScope('validation');
    const module = device.createShaderModule({ code: WGSL });
    const pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });
    const uniforms = device.createBuffer({ size: 48, usage: BUFFER_USAGE_UNIFORM | BUFFER_USAGE_COPY_DST });
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uniforms } }],
    });
    const refused = await device.popErrorScope();
    if (refused !== null) {
      throw new Error(refused.message);
    }
    const context = canvas.getContext('webgpu') as GpuCanvasContext | null;
    if (context === null) {
      device.destroy();
      return null;
    }
    context.configure({ device, format, alphaMode: 'opaque' });
    const gpuDevice = device;
    // `destroy()` (our own dispose) reports 'destroyed'; anything else is the GPU taking the device away
    let gone = false;
    const lost = gpuDevice.lost.then(({ reason, message }) => {
      if (reason === 'destroyed') {
        return new Promise<void>(() => {});
      }
      gone = true;
      console.warn(`[water] the WebGPU device was lost (${reason}): ${message}`);
    });
    return {
      name: 'webgpu',
      lost,
      back: lost,
      draw({ deep, shallow, bright, scale }, t, width, height) {
        if (gone) {
          return;
        }
        gpuDevice.queue.writeBuffer(
          uniforms,
          0,
          new Float32Array([width, height, t, bright, ...deep, scale, ...shallow, 0]),
        );
        const encoder = gpuDevice.createCommandEncoder();
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: context.getCurrentTexture().createView(),
              clearValue: { r: 0, g: 0, b: 0, a: 1 },
              loadOp: 'clear',
              storeOp: 'store',
            },
          ],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.draw(3);
        pass.end();
        gpuDevice.queue.submit([encoder.finish()]);
      },
      dispose() {
        gpuDevice.destroy();
      },
    };
  } catch (err: unknown) {
    console.warn('[water] WebGPU could not draw the water; trying WebGL2', err);
    device?.destroy();
    return null;
  }
}
