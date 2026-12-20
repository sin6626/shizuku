/**
 * The water's two drawings, each written twice: once for WebGL2 (GLSL) and once for WebGPU (WGSL). `layout` is the
 * one list of their uniforms, in the order and sizes of the WGSL struct (a name starting with `_` is padding), so both
 * pipelines are handed the same packed values (`packUniforms`) and cannot drift apart (water-shaders.test.ts).
 */
export interface WaterProgram {
  readonly glsl: string;
  readonly wgsl: string;
  readonly layout: readonly (readonly [name: string, size: 1 | 2 | 3])[];
  /** Whether it samples the reflection strip (binding 1 and 2 in WGSL, `strip` in GLSL). */
  readonly strip: boolean;
}

export type UniformValues = Readonly<Record<string, number | readonly number[]>>;

/** The values in the layout's order, as one block of floats for a uniform buffer; padding is zero. */
export function packUniforms(program: WaterProgram, values: UniformValues): Float32Array {
  const packed: number[] = [];
  for (const [name, size] of program.layout) {
    const value = name.startsWith('_') ? Array.from({ length: size }, () => 0) : values[name];
    const list = typeof value === 'number' ? [value] : value;
    if (list === undefined || list.length !== size) {
      throw new Error(`[water] uniform ${name} needs ${size} value(s)`);
    }
    packed.push(...list);
  }
  return new Float32Array(packed);
}

export const GLSL_VERTEX = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`;

/* The caustic light itself: where the ripples' light lines cross, it is near 1. The same in both languages. */
const GLSL_CAUSTIC = `
float caustic(vec2 uv, float tm) {
  vec2 p = mod(uv * 6.28318, 6.28318) - 250.0;
  vec2 i = p;
  float c = 1.0;
  float k = 0.005;
  for (int n = 0; n < 5; n++) {
    float tt = tm * (1.0 - (3.5 / float(n + 1)));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / k), p.y / (cos(i.y + tt) / k)));
  }
  c /= 5.0;
  c = 1.17 - pow(c, 1.4);
  return clamp(pow(abs(c), 8.0), 0.0, 1.0);
}`;

const WGSL_CAUSTIC = `
fn caustic(uv: vec2f, tm: f32) -> f32 {
  let tau = 6.28318;
  let q = uv * tau;
  let p = q - tau * floor(q / tau) - vec2f(250.0);
  var i = p;
  var c = 1.0;
  let k = 0.005;
  for (var n = 0; n < 5; n++) {
    let tt = tm * (1.0 - (3.5 / f32(n + 1)));
    i = p + vec2f(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2f(p.x / (sin(i.x + tt) / k), p.y / (cos(i.y + tt) / k)));
  }
  c /= 5.0;
  c = 1.17 - pow(c, 1.4);
  return clamp(pow(abs(c), 8.0), 0.0, 1.0);
}`;

const WGSL_VERTEX = `
@vertex
fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  var corner = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(corner[index], 0.0, 1.0);
}`;

/**
 * Behind the wall and the viewer: caustic light on water. Where the ripples' light lines cross the colour reaches
 * towards `shallow`; elsewhere it stays near `deep`.
 */
export const CAUSTIC: WaterProgram = {
  layout: [
    ['res', 2],
    ['t', 1],
    ['bright', 1],
    ['deep', 3],
    ['scale', 1],
    ['shallow', 3],
    ['_pad', 1],
  ],
  strip: false,
  glsl: `#version 300 es
precision highp float;
uniform vec2 res;
uniform float t;
uniform float bright;
uniform vec3 deep;
uniform float scale;
uniform vec3 shallow;
out vec4 o;
${GLSL_CAUSTIC}
void main() {
  float v = caustic(gl_FragCoord.xy / res.y * scale, t);
  o = vec4(mix(deep, shallow, min(1.0, 0.15 + v * bright)), 1.0);
}`,
  wgsl: `
struct U {
  res: vec2f,
  t: f32,
  bright: f32,
  deep: vec3f,
  scale: f32,
  shallow: vec3f,
  _pad: f32,
};
@group(0) @binding(0) var<uniform> u: U;
${WGSL_VERTEX}
${WGSL_CAUSTIC}
@fragment
fn fs(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  // Fragment y counts from the top here, from the bottom in GLSL
  let v = caustic(vec2f(frag.x, u.res.y - frag.y) / u.res.y * u.scale, u.t);
  return vec4f(mix(u.deep, u.shallow, min(1.0, 0.15 + v * u.bright)), 1.0);
}`,
};

/*
 * The hall's floor, in CSS px with y counted down from the horizon. The floor is a plane seen from eye height: the row
 * y px under the horizon is nearer than the wall by EYE / (EYE + y), so it is drawn larger by m = (EYE + y) / EYE and
 * slides by m times the wall's scroll. X is the floor point under the pixel in wall px, Z how far in front of the
 * wall it lies. Still water is the hall's own colour darkening towards the foot, with the caustic light at 0.04; the
 * walk (`stir`, 0-1) lifts the light to 0.54, out of the dark from the horizon down over 56px so there is no band's
 * edge, and sets glints on its crests. Each work comes back from the strip of flipped thumbnails, bent sideways by
 * the ripples (0.3 px at rest, up to 5 px more the harder the walk, more near the viewer), softer with depth, broken
 * into bands while the water moves, and fading away from the horizon.
 */
export const FLOOR: WaterProgram = {
  layout: [
    ['res', 2],
    ['px', 1],
    ['scroll', 1],
    ['t', 1],
    ['rt', 1],
    ['stir', 1],
    ['mirror', 1],
    ['top', 3],
    ['fade', 1],
    ['deep', 3],
    ['_a', 1],
    ['shallow', 3],
    ['_b', 1],
    ['glint', 3],
    ['_c', 1],
    ['tint', 3],
    ['_d', 1],
    ['stripSize', 2],
    ['_e', 2],
  ],
  strip: true,
  glsl: `#version 300 es
precision highp float;
uniform vec2 res;
uniform float px;
uniform float scroll;
uniform float t;
uniform float rt;
uniform float stir;
uniform float mirror;
uniform vec3 top;
uniform float fade;
uniform vec3 deep;
uniform vec3 shallow;
uniform vec3 glint;
uniform vec3 tint;
uniform vec2 stripSize;
uniform sampler2D strip;
out vec4 o;
const float EYE = 300.0;
const float DEPTH = 1250.0;
${GLSL_CAUSTIC}
/* The works as the water gives them back: the strip sampled where the ripple bends the light, softer with depth */
vec4 reflection(vec2 at, float blur) {
  vec4 r = vec4(0.0);
  for (int k = -2; k <= 2; k++) {
    r += texture(strip, (at + vec2(0.0, float(k) * blur)) / stripSize);
  }
  r += texture(strip, (at + vec2(-blur, 0.0)) / stripSize);
  r += texture(strip, (at + vec2(blur, 0.0)) / stripSize);
  return r / 7.0;
}
void main() {
  float x = gl_FragCoord.x / px;
  float y = (res.y - gl_FragCoord.y) / px;
  float m = (EYE + y) / EYE;
  float X = scroll + (x - res.x / px * 0.5) / m;
  float Z = DEPTH * y / (EYE + y);
  vec2 w = vec2(X, Z * 1.5);
  float l1 = caustic(w / 230.0, t);
  float l2 = caustic(vec2(w.x * 0.86 + w.y * 0.3, w.y * 1.15 - w.x * 0.18) / 160.0 + 3.7, t * 1.27 + 4.0);
  float light = max(l1, l2 * 0.85) * smoothstep(0.0, 56.0, y);
  vec3 water = mix(top, deep, smoothstep(0.0, 96.0, y));
  water = mix(water, shallow, (0.04 + 0.5 * stir) * light);
  float amp = (0.3 + 5.0 * stir) * (0.35 + 0.65 * y / 96.0);
  vec2 bend = amp * vec2(
    0.6 * sin(Z * 0.09 - rt * 2.2 + X * 0.006) + 0.4 * sin(Z * 0.21 + rt * 3.1 - X * 0.013),
    0.12 * sin(Z * 0.15 - rt * 2.7));
  vec4 r = reflection(vec2(x, y) + bend, 0.5 + y * 0.03 + stir * 0.8);
  float bands = 0.5 + 0.25 * sin(Z * 0.16 - rt * 2.6 + X * 0.004) + 0.25 * sin(Z * 0.27 + rt * 1.9 - X * 0.009);
  float f = mirror * (1.0 - 0.22 * stir * bands * smoothstep(0.0, 30.0, y)) * exp(-y / fade);
  vec3 col = water * (1.0 - r.a * f) + r.rgb * tint * f;
  float g = smoothstep(0.75, 1.0, light) * stir;
  col = mix(col, glint, g * 0.28);
  o = vec4(col, 1.0);
}`,
  wgsl: `
struct U {
  res: vec2f,
  px: f32,
  scroll: f32,
  t: f32,
  rt: f32,
  stir: f32,
  mirror: f32,
  top: vec3f,
  fade: f32,
  deep: vec3f,
  _a: f32,
  shallow: vec3f,
  _b: f32,
  glint: vec3f,
  _c: f32,
  tint: vec3f,
  _d: f32,
  stripSize: vec2f,
  _e: vec2f,
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var stripTexture: texture_2d<f32>;
@group(0) @binding(2) var stripSampler: sampler;
const EYE = 300.0;
const DEPTH = 1250.0;
${WGSL_VERTEX}
${WGSL_CAUSTIC}
fn reflection(at: vec2f, blur: f32) -> vec4f {
  var r = vec4f(0.0);
  for (var k = -2; k <= 2; k++) {
    r += textureSample(stripTexture, stripSampler, (at + vec2f(0.0, f32(k) * blur)) / u.stripSize);
  }
  r += textureSample(stripTexture, stripSampler, (at + vec2f(-blur, 0.0)) / u.stripSize);
  r += textureSample(stripTexture, stripSampler, (at + vec2f(blur, 0.0)) / u.stripSize);
  return r / 7.0;
}
@fragment
fn fs(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  // Fragment y counts from the top here, which is already the horizon
  let x = frag.x / u.px;
  let y = frag.y / u.px;
  let m = (EYE + y) / EYE;
  let X = u.scroll + (x - u.res.x / u.px * 0.5) / m;
  let Z = DEPTH * y / (EYE + y);
  let w = vec2f(X, Z * 1.5);
  let l1 = caustic(w / 230.0, u.t);
  let l2 = caustic(vec2f(w.x * 0.86 + w.y * 0.3, w.y * 1.15 - w.x * 0.18) / 160.0 + 3.7, u.t * 1.27 + 4.0);
  let light = max(l1, l2 * 0.85) * smoothstep(0.0, 56.0, y);
  var water = mix(u.top, u.deep, smoothstep(0.0, 96.0, y));
  water = mix(water, u.shallow, (0.04 + 0.5 * u.stir) * light);
  let amp = (0.3 + 5.0 * u.stir) * (0.35 + 0.65 * y / 96.0);
  let bend = amp * vec2f(
    0.6 * sin(Z * 0.09 - u.rt * 2.2 + X * 0.006) + 0.4 * sin(Z * 0.21 + u.rt * 3.1 - X * 0.013),
    0.12 * sin(Z * 0.15 - u.rt * 2.7));
  let r = reflection(vec2f(x, y) + bend, 0.5 + y * 0.03 + u.stir * 0.8);
  let bands = 0.5 + 0.25 * sin(Z * 0.16 - u.rt * 2.6 + X * 0.004) + 0.25 * sin(Z * 0.27 + u.rt * 1.9 - X * 0.009);
  let f = u.mirror * (1.0 - 0.22 * u.stir * bands * smoothstep(0.0, 30.0, y)) * exp(-y / u.fade);
  var col = water * (1.0 - r.a * f) + r.rgb * u.tint * f;
  let g = smoothstep(0.75, 1.0, light) * u.stir;
  col = mix(col, u.glint, g * 0.28);
  return vec4f(col, 1.0);
}`,
};
