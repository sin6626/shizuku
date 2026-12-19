import type { WaterLook } from './looks';
import { GLSL_FRAGMENT, GLSL_VERTEX } from './shaders';

/** Draws one frame of water at time `t` into a canvas already sized `width` × `height`. */
export interface Painter {
  readonly name: 'webgpu' | 'webgl2';
  /** Settles when the GPU takes this painter away (a lost WebGPU device or WebGL2 context). */
  readonly lost: Promise<void>;
  /** Settles when a new painter can be built: at once for WebGPU, when the context is restored for WebGL2. */
  readonly back: Promise<void>;
  draw(look: WaterLook, t: number, width: number, height: number): void;
  dispose(): void;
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
export function createWebGl2Painter(canvas: HTMLCanvasElement): Painter | null {
  try {
    const gl = canvas.getContext('webgl2');
    if (gl === null) {
      return null;
    }
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, GLSL_VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, GLSL_FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? 'the water program did not link');
    }
    gl.useProgram(program);
    // One triangle that covers the whole canvas
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'a');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    const uniform = (name: string) => gl.getUniformLocation(program, name);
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
      draw({ deep, shallow, bright, scale }, t, width, height) {
        if (gone) {
          return;
        }
        gl.viewport(0, 0, width, height);
        gl.uniform2f(uniform('res'), width, height);
        gl.uniform1f(uniform('t'), t);
        gl.uniform3fv(uniform('deep'), deep);
        gl.uniform3fv(uniform('shallow'), shallow);
        gl.uniform1f(uniform('bright'), bright);
        gl.uniform1f(uniform('scale'), scale);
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
