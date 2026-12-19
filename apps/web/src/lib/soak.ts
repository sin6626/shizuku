/** How far each wave pushes the edge in and out, as a share of the radius, and how many times it goes round. */
const WAVES = [
  { amplitude: 0.07, times: 3 },
  { amplitude: 0.045, times: 5 },
  { amplitude: 0.025, times: 8 },
  { amplitude: 0.012, times: 13 },
] as const;
/** At its fullest the radius reaches this far past the farthest corner, so even the deepest dip in the edge covers it. */
export const SOAK_OVERSHOOT = 1 / (1 - WAVES.reduce((sum, wave) => sum + wave.amplitude, 0)) + 0.002;
const POINTS = 96;

/** Slow to start, quick through the middle, slow to settle: water taking to paper. */
export function soakEase(p: number): number {
  return p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
}

/** One random starting phase per wave, so no two soaks have the same edge. */
export function soakPhases(random: () => number = Math.random): readonly number[] {
  return WAVES.map(() => random() * 2 * Math.PI);
}

/**
 * The edge of water soaking out from (x, y) at `progress` (0–1) of the way: a closed SVG path whose radius wavers
 * round the circle and slowly drifts with `ms`, less and less as it settles. At progress 1 it covers every point within `reach` of (x, y).
 */
export function soakOutline(
  x: number,
  y: number,
  reach: number,
  progress: number,
  phases: readonly number[],
  ms: number,
): string {
  const done = Math.min(1, Math.max(0, progress));
  const radius = soakEase(done) * reach * SOAK_OVERSHOOT;
  // The edge wanders while the water runs and stills as it settles; what little it still gives back at the end is
  // past the farthest corner, off the screen
  const drift = (ms / 600) * (1 - done);
  let d = '';
  for (let i = 0; i < POINTS; i++) {
    const angle = (i / POINTS) * 2 * Math.PI;
    let scale = 1;
    for (const [w, { amplitude, times }] of WAVES.entries()) {
      scale += amplitude * Math.sin(times * angle + (phases[w] ?? 0) + drift);
    }
    const r = radius * scale;
    d += `${i === 0 ? 'M' : 'L'}${(x + r * Math.cos(angle)).toFixed(1)} ${(y + r * Math.sin(angle)).toFixed(1)}`;
  }
  return `${d}Z`;
}
