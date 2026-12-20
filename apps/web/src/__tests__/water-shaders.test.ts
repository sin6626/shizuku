import { describe, expect, it } from 'vitest';

import { CAUSTIC, FLOOR, packUniforms, type WaterProgram } from '../lib/water/shaders';

const GLSL_TYPES = { 1: 'float', 2: 'vec2', 3: 'vec3' } as const;
const WGSL_TYPES = { 1: 'f32', 2: 'vec2f', 3: 'vec3f' } as const;

/** The WGSL struct's fields, in order: name and type. */
const structOf = (wgsl: string) =>
  [...wgsl.slice(wgsl.indexOf('struct U {'), wgsl.indexOf('};')).matchAll(/^\s+(\w+): (\w+),$/gm)].map(([, name, type]) => [
    name,
    type,
  ]);

/** Every number written in one function's body, so two translations of it can be compared. */
const numbersIn = (source: string, from: string) => {
  const open = source.indexOf('{', source.indexOf(from));
  const body = source.slice(open, source.indexOf('\n}', open));
  return (body.match(/\d+\.\d+|\b\d+\b/g) ?? []).map(Number).sort((a, b) => a - b);
};

describe.each([
  ['caustic', CAUSTIC],
  ['floor', FLOOR],
] as const)('the %s water, drawn by WebGL2 and WebGPU alike', (_name, program: WaterProgram) => {
  it('has one list of uniforms that the WGSL struct follows field for field', () => {
    expect(structOf(program.wgsl)).toEqual(program.layout.map(([name, size]) => [name, WGSL_TYPES[size]]));
  });

  it('declares every uniform in GLSL with the same size', () => {
    for (const [name, size] of program.layout.filter(([name]) => !name.startsWith('_'))) {
      expect(program.glsl, name).toContain(`uniform ${GLSL_TYPES[size]} ${name};`);
    }
    expect(program.glsl.includes('uniform sampler2D strip;')).toBe(program.strip);
    expect(program.wgsl.includes('texture_2d<f32>')).toBe(program.strip);
  });

  it('packs the uniforms without the gaps WGSL would leave before a vector', () => {
    let at = 0;
    for (const [name, size] of program.layout) {
      // A vec3 starts on 16 bytes and a vec2 on 8, or the GPU would read it from somewhere else than JS wrote it
      expect(at % (size === 3 ? 4 : size), name).toBe(0);
      at += size;
    }
    expect(at % 4).toBe(0);
    const values = Object.fromEntries(program.layout.map(([name, size]) => [name, size === 1 ? 1 : Array(size).fill(1)]));
    const packed = packUniforms(program, values);
    expect(packed.length).toBe(at);
    expect([...packed].filter((v) => v === 0).length).toBe(
      program.layout.filter(([name]) => name.startsWith('_')).reduce((sum, [, size]) => sum + size, 0),
    );
  });

  it('says which uniform is missing instead of drawing with a hole', () => {
    expect(() => packUniforms(program, {})).toThrow(/uniform res/);
  });
});

describe("the floor's shader", () => {
  it('is the same drawing in GLSL and WGSL: every number of the one is in the other', () => {
    expect(numbersIn(FLOOR.wgsl, 'fn fs(')).toEqual(numbersIn(FLOOR.glsl, 'void main()'));
    expect(numbersIn(FLOOR.wgsl, 'fn reflection(')).toEqual(numbersIn(FLOOR.glsl, 'vec4 reflection('));
  });

  it('wakes with the walk and is a dark still water without it', () => {
    expect(FLOOR.glsl).toContain('(0.04 + 0.5 * stir) * light');
    expect(FLOOR.glsl).toContain('smoothstep(0.0, 56.0, y)');
    expect(FLOOR.glsl).toContain('(0.3 + 5.0 * stir)');
  });
});
