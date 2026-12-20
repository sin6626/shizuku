import type { WaterProgram } from './shaders';
import { warnStripRefused, type Painter } from './webgl2';

/* The parts of WebGPU the water uses. The platform types are not part of this project's TypeScript, and a handful of
   structural ones is all the water needs. */
interface GpuBuffer {}
interface GpuTexture {
  readonly width: number;
  readonly height: number;
  createView(): unknown;
  destroy(): void;
}
interface GpuDevice {
  readonly queue: {
    writeBuffer(buffer: GpuBuffer, offset: number, data: Float32Array): void;
    copyExternalImageToTexture(
      source: { source: HTMLCanvasElement },
      destination: { texture: GpuTexture; premultipliedAlpha: boolean },
      size: readonly [number, number],
    ): void;
    submit(commands: readonly unknown[]): void;
  };
  createShaderModule(descriptor: { code: string }): unknown;
  createRenderPipeline(descriptor: unknown): { getBindGroupLayout(index: number): unknown };
  createBuffer(descriptor: { size: number; usage: number }): GpuBuffer;
  createTexture(descriptor: { size: readonly [number, number]; format: string; usage: number }): GpuTexture;
  createSampler(descriptor: unknown): unknown;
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
const TEXTURE_USAGE_COPY_DST = 0x02;
const TEXTURE_USAGE_TEXTURE_BINDING = 0x04;
const TEXTURE_USAGE_RENDER_ATTACHMENT = 0x10;

/**
 * The WebGPU way, or null when the browser has none or the adapter, device or shader is refused (the reason is
 * warned, and the caller falls through to WebGL2). Everything that can fail is done before the canvas is given a
 * WebGPU context, because a canvas that has one can no longer be drawn with WebGL.
 */
export async function createWebGpuPainter(canvas: HTMLCanvasElement, program: WaterProgram): Promise<Painter | null> {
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
    const gpuDevice = device;
    const format = gpu.getPreferredCanvasFormat();
    device.pushErrorScope('validation');
    const module = device.createShaderModule({ code: program.wgsl });
    const pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });
    const size = program.layout.reduce((sum, [, n]) => sum + n, 0) * 4;
    const uniforms = device.createBuffer({ size, usage: BUFFER_USAGE_UNIFORM | BUFFER_USAGE_COPY_DST });
    const groupWith = (more: readonly unknown[]) =>
      gpuDevice.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: uniforms } }, ...more],
      });
    // The floor's strip: a texture as large as the last strip (one clear pixel until the first), with its sampler
    const sampler = program.strip
      ? device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' })
      : null;
    let texture: GpuTexture | null = null;
    // A bind group must give exactly the bindings the shader reads: the uniforms, and the strip when it has one
    let group = sampler === null ? groupWith([]) : null;
    const bindStrip = (width: number, height: number) => {
      texture?.destroy();
      texture = gpuDevice.createTexture({
        size: [width, height],
        format: 'rgba8unorm',
        usage: TEXTURE_USAGE_COPY_DST | TEXTURE_USAGE_TEXTURE_BINDING | TEXTURE_USAGE_RENDER_ATTACHMENT,
      });
      group = groupWith([
        { binding: 1, resource: texture.createView() },
        { binding: 2, resource: sampler },
      ]);
      return texture;
    };
    if (sampler !== null) {
      bindStrip(1, 1);
    }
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
    // `destroy()` (our own dispose) reports 'destroyed'; anything else is the GPU taking the device away
    let gone = false;
    const lost = gpuDevice.lost.then(({ reason, message }) => {
      if (reason === 'destroyed') {
        return new Promise<void>(() => {});
      }
      gone = true;
      console.warn(`[water] the WebGPU device was lost (${reason}): ${message}`);
    });
    let stripVersion = -1;
    let stripRefused = false;
    return {
      name: 'webgpu',
      lost,
      back: lost,
      draw(values, width, height, strip) {
        if (gone) {
          return;
        }
        gpuDevice.queue.writeBuffer(uniforms, 0, values);
        if (sampler !== null && strip !== undefined && !stripRefused && strip.version !== stripVersion) {
          stripVersion = strip.version;
          const { width: w, height: h } = strip.source;
          try {
            const target = texture?.width === w && texture.height === h ? texture : bindStrip(w, h);
            gpuDevice.queue.copyExternalImageToTexture({ source: strip.source }, { texture: target, premultipliedAlpha: true }, [w, h]);
          } catch (err: unknown) {
            stripRefused = true;
            bindStrip(1, 1);
            warnStripRefused(err);
          }
        }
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
