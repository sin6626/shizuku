/** How long the colour takes to sweep the first screen, from its top-left corner to its bottom-right. */
const SWEEP_MS = 720;
/** A breath before the first picture; the sweep starts while a page turn is still gathering, and overlaps it. */
const LEAD_MS = 120;
/** Pictures that mount this long after arriving (more pages, another view) develop as they load. */
const LATE_MS = 1500;

let arrivedAt = Number.NEGATIVE_INFINITY;

/** The visitor has just arrived on a wall: its first screen develops in order, top-left to bottom-right. */
export function markArrival(): void {
  arrivedAt = performance.now();
}

/**
 * When a picture on the first screen may develop, as a time on performance.now(); 0 when it may develop at once.
 * The order is by where its centre sits: further right and further down comes later.
 */
export function developSlot(print: Element): number {
  // Checked before measuring, so pictures arriving later (more pages, another view) cost no layout read
  if (performance.now() - arrivedAt > LATE_MS) {
    return 0;
  }
  const box = print.getBoundingClientRect();
  if (
    box.bottom < 0 ||
    box.right < 0 ||
    box.left > window.innerWidth ||
    box.top > window.innerHeight ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return 0;
  }
  const across = Math.min(1, Math.max(0, (box.left + box.width / 2) / window.innerWidth));
  const down = Math.min(1, Math.max(0, (box.top + box.height / 2) / window.innerHeight));
  return arrivedAt + LEAD_MS + ((across + down) / 2) * SWEEP_MS;
}
