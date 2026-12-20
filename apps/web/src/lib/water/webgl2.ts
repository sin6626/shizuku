import { GLSL_VERTEX, type WaterProgram } from './shaders';

/** A drawing the floor samples: the works' reflections, drawn again under a new version whenever they change. */
export interface StripImage {
  readonly source: HTMLCanvasElement;
  readonly version: number;
}

/** Draws one frame of a water program into a canvas already sized `width` × `height`. */
export interface Painter {
  readonly name: 'webgpu' | 'webgl2';
  /** Settles when the GPU takes this painter away (a lost WebGPU device or WebGL2 context). */
  readonly lost: Promise<void>;
  /** Settles when a new painter can be built: at once for WebGPU, when the context is restored for WebGL2. */
  readonly back: Promise<void>;
  /** `uniforms` packed in the program's layout (packUniforms); `strip` only for a program that samples one. */
  draw(uniforms: Float32Array, width: number, height: number, strip?: StripImage): void;
  dispose(): void;
}

/** A strip that cannot go on the GPU (a picture that slipped past CORS taints it): the floor goes on without reflections. */
export function warnStripRefused(err: unknown): void {
  console.warn('[water] the reflections could not be handed to the GPU; the floor goes on without them', err);
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (shader === null) {
    throw new Error('WebGL2 gave no shader');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) ?? 'the water shader did not compile');
  }
  return shader;
}

/** The WebGL2 way, or null when the browser has none (or its shader will not build; the reason is warned). */
export function createWebGl2Painter(canvas: HTMLCanvasElement, program: WaterProgram): Painter | null {
  try {
    const gl = canvas.getContext('webgl2');
    if (gl === null) {
      return null;
    }
    const linked = gl.createProgram();
    gl.attachShader(linked, compile(gl, gl.VERTEX_SHADER, GLSL_VERTEX));
    gl.attachShader(linked, compile(gl, gl.FRAGMENT_SHADER, program.glsl));
    gl.linkProgram(linked);
    if (!gl.getProgramParameter(linked, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(linked) ?? 'the water program did not link');
    }
    gl.useProgram(linked);
    // One triangle that covers the whole canvas
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(linked, 'a');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    // Where each value of the packed block goes
    let offset = 0;
    const slots: Array<{ at: WebGLUniformLocation | null; offset: number; size: 1 | 2 | 3 }> = [];
    for (const [name, size] of program.layout) {
      if (!name.startsWith('_')) {
        slots.push({ at: gl.getUniformLocation(linked, name), offset, size });
      }
      offset += size;
    }
    // Until the first strip arrives the floor samples one clear pixel: an empty texture would read as black
    let stripVersion = -1;
    let stripRefused = false;
    if (program.strip) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      // The shader adds the strip's colours over the water as they are, so they come premultiplied
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.uniform1i(gl.getUniformLocation(linked, 'strip'), 0);
    }
    // Cancelling the loss event lets the browser give the context back, but its program and buffer are gone by then:
    // `back` settles on the restoring, and the caller builds the painter again.
    let gone = false;
    let restored = () => {};
    let lose = () => {};
    const back = new Promise<void>((resolve) => {
      restored = resolve;
    });
    const lost = new Promise<void>((resolve) => {
      lose = resolve;
    });
    const onLost = (event: Event) => {
      event.preventDefault();
      gone = true;
      lose();
    };
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', restored);
    return {
      name: 'webgl2',
      lost,
      back,
      draw(uniforms, width, height, strip) {
        if (gone) {
          return;
        }
        gl.viewport(0, 0, width, height);
        for (const { at, offset: from, size } of slots) {
          const value = uniforms.subarray(from, from + size);
          if (size === 1) {
            gl.uniform1f(at, value[0]!);
          } else if (size === 2) {
            gl.uniform2fv(at, value);
          } else {
            gl.uniform3fv(at, value);
          }
        }
        if (program.strip && strip !== undefined && !stripRefused && strip.version !== stripVersion) {
          stripVersion = strip.version;
          try {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, strip.source);
          } catch (err: unknown) {
            stripRefused = true;
            warnStripRefused(err);
          }
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
      dispose() {
        canvas.removeEventListener('webglcontextlost', onLost);
        canvas.removeEventListener('webglcontextrestored', restored);
        // A context that was lost is the one the next painter is about to get back: leave it alone
        if (!gone) {
          gl.getExtension('WEBGL_lose_context')?.loseContext();
        }
      },
    };
  } catch (err: unknown) {
    console.warn('[water] WebGL2 could not draw the water; it stays one flat colour', err);
    return null;
  }
}
