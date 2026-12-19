/**
 * Caustic light on water, the same drawing twice: once for WebGL2 (GLSL) and once for WebGPU (WGSL). Where the
 * ripples' light lines cross, `v` is near 1 and the colour reaches towards `shallow`; elsewhere it stays near `deep`.
 */
export const GLSL_VERTEX = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`;

export const GLSL_FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 res;
uniform float t;
uniform vec3 deep;
uniform vec3 shallow;
uniform float bright;
uniform float scale;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / res.y * scale;
  vec2 p = mod(uv * 6.28318, 6.28318) - 250.0;
  vec2 i = p;
  float c = 1.0;
  float k = 0.005;
  for (int n = 0; n < 5; n++) {
    float tt = t * (1.0 - (3.5 / float(n + 1)));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / k), p.y / (cos(i.y + tt) / k)));
  }
  c /= 5.0;
  c = 1.17 - pow(c, 1.4);
  float v = clamp(pow(abs(c), 8.0), 0.0, 1.0);
  o = vec4(mix(deep, shallow, min(1.0, 0.15 + v * bright)), 1.0);
}`;

/** Uniforms, 48 bytes: res (8), t, bright, deep (12) + scale, shallow (12) + padding. */
export const WGSL = `
struct U {
  res: vec2f,
  t: f32,
  bright: f32,
  deep: vec3f,
  scale: f32,
  shallow: vec3f,
  pad: f32,
};
@group(0) @binding(0) var<uniform> u: U;

@vertex
fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  var corner = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(corner[index], 0.0, 1.0);
}

@fragment
fn fs(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  // Fragment y counts from the top here, from the bottom in GLSL
  let uv = vec2f(frag.x, u.res.y - frag.y) / u.res.y * u.scale;
  let tau = 6.28318;
  let q = uv * tau;
  let p = q - tau * floor(q / tau) - vec2f(250.0);
  var i = p;
  var c = 1.0;
  let k = 0.005;
  for (var n = 0; n < 5; n++) {
    let tt = u.t * (1.0 - (3.5 / f32(n + 1)));
    i = p + vec2f(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2f(p.x / (sin(i.x + tt) / k), p.y / (cos(i.y + tt) / k)));
  }
  c /= 5.0;
  c = 1.17 - pow(c, 1.4);
  let v = clamp(pow(abs(c), 8.0), 0.0, 1.0);
  return vec4f(mix(u.deep, u.shallow, min(1.0, 0.15 + v * u.bright)), 1.0);
}`;
