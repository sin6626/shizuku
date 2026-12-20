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

export type WaterKind = 'wall' | 'floor' | 'viewer';
export type WaterTheme = 'light' | 'dark';

const hex = (value: string): Rgb => [
  Number.parseInt(value.slice(1, 3), 16) / 255,
  Number.parseInt(value.slice(3, 5), 16) / 255,
  Number.parseInt(value.slice(5, 7), 16) / 255,
];

/**
 * Behind the public wall white text sits on the water, so even its brightest light stays dark enough for it:
 * white keeps 4.5:1 against `brightest`, which is why light's `shallow` stops at #3573c4 and not at the board's
 * near-white. The hall's floor carries no text and is pale in light, deep slate at night. The viewer's water is a shade
 * deeper than the wall's and barely moves, so the picture held up out of it is the only bright thing on the screen.
 */
export const WATER_LOOKS: Readonly<Record<WaterKind, Readonly<Record<WaterTheme, WaterLook>>>> = {
  wall: {
    light: { deep: hex('#0b4f9e'), shallow: hex('#3573c4'), bright: 0.85, scale: 2.2, speed: 0.35 },
    dark: { deep: hex('#0a1a2e'), shallow: hex('#1e4a80'), bright: 0.7, scale: 2.2, speed: 0.35 },
  },
  floor: {
    light: { deep: hex('#f6f9fd'), shallow: hex('#b3d1f2'), bright: 0.5, scale: 0.9, speed: 0.16 },
    dark: { deep: hex('#11161c'), shallow: hex('#2e5285'), bright: 0.45, scale: 0.9, speed: 0.16 },
  },
  viewer: {
    light: { deep: hex('#08376f'), shallow: hex('#2a5f9f'), bright: 0.6, scale: 1.6, speed: 0.08 },
    dark: { deep: hex('#081525'), shallow: hex('#1a3f6e'), bright: 0.6, scale: 1.6, speed: 0.08 },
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
