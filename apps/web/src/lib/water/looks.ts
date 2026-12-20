/** Linear-light-agnostic sRGB, each channel 0-1, as the shader takes it. */
export type Rgb = readonly [number, number, number];

/** How one water looks: its two colours, how far the light reaches into the second, the size of the ripples, how fast it moves. */
export interface WaterLook {
  readonly deep: Rgb;
  readonly shallow: Rgb;
  /** 0-1: how much of the way to `shallow` the brightest light gets, beyond the 0.15 every point starts at. */
  readonly bright: number;
  readonly scale: number;
  readonly speed: number;
}

export type WaterKind = 'wall' | 'viewer';
export type WaterTheme = 'light' | 'dark';

const hex = (value: string): Rgb => [
  Number.parseInt(value.slice(1, 3), 16) / 255,
  Number.parseInt(value.slice(3, 5), 16) / 255,
  Number.parseInt(value.slice(5, 7), 16) / 255,
];

/**
 * Behind the public wall white text sits on the water, so even its brightest light stays dark enough for it:
 * white keeps 4.5:1 against `brightest`, which is why light's `shallow` stops at #3573c4 and not at the board's
 * near-white. The viewer's water is a shade deeper than the wall's and barely moves, so the picture held up out of it
 * is the only bright thing on the screen. The hall's floor is a water of its own (FLOOR_LOOKS).
 */
export const WATER_LOOKS: Readonly<Record<WaterKind, Readonly<Record<WaterTheme, WaterLook>>>> = {
  wall: {
    light: { deep: hex('#0b4f9e'), shallow: hex('#3573c4'), bright: 0.85, scale: 2.2, speed: 0.35 },
    dark: { deep: hex('#0a1a2e'), shallow: hex('#1e4a80'), bright: 0.7, scale: 2.2, speed: 0.35 },
  },
  viewer: {
    light: { deep: hex('#08376f'), shallow: hex('#2a5f9f'), bright: 0.6, scale: 1.6, speed: 0.08 },
    dark: { deep: hex('#081525'), shallow: hex('#1a3f6e'), bright: 0.6, scale: 1.6, speed: 0.08 },
  },
};

/** How the hall's floor looks (shaders.ts FLOOR draws it). */
export interface FloorLook {
  /** The water at the horizon: the hall's own wall colour (--color-hall), so the floor meets the wall without a seam. */
  readonly top: Rgb;
  /** The water at the foot of the screen, a shade deeper. */
  readonly deep: Rgb;
  /** The caustic light the walk wakes. */
  readonly shallow: Rgb;
  /** The glints on the ripples' crests while the hall is walked. */
  readonly glint: Rgb;
  /** What the water does to a reflection's colour. */
  readonly tint: Rgb;
  /** How much of a work the water gives back at the horizon, 0-1. */
  readonly mirror: number;
  /** How far below the horizon, in CSS px, a reflection fades to 1/e. */
  readonly fade: number;
  /** How fast the water drifts while nobody walks. */
  readonly speed: number;
}

/**
 * The floor carries no text. Still, it is the hall's own colour going a shade deeper towards the viewer, and the
 * works' reflections lie in it; walked, its caustic light and glints wake (2026-12-20, Sin's pick A on the artboard
 * `shizuku-hall-water`).
 */
export const FLOOR_LOOKS: Readonly<Record<WaterTheme, FloorLook>> = {
  light: {
    top: hex('#f7fafd'),
    deep: hex('#ecf3fb'),
    shallow: hex('#a9cbf1'),
    glint: hex('#3c88e5'),
    tint: [0.97, 0.98, 1],
    mirror: 0.26,
    fade: 48,
    speed: 0.16,
  },
  dark: {
    top: hex('#11161c'),
    deep: hex('#0b1118'),
    shallow: hex('#2e5285'),
    glint: hex('#9cbcef'),
    tint: [0.8, 0.86, 0.94],
    mirror: 0.42,
    fade: 52,
    speed: 0.16,
  },
};

/** The lightest colour the water ever shows: the shader mixes `deep` towards `shallow` by 0.15 + light * bright at most. */
export function brightest({ deep, shallow, bright }: WaterLook): Rgb {
  const along = Math.min(1, 0.15 + bright);
  const mix = (i: 0 | 1 | 2) => deep[i] + (shallow[i] - deep[i]) * along;
  return [mix(0), mix(1), mix(2)];
}

export function toCss([r, g, b]: Rgb): string {
  return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
}

export function toHex(color: Rgb): string {
  return `#${color.map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('')}`;
}
