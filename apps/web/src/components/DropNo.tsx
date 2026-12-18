/**
 * Every picture on a wall has a drop number, counted from the oldest one: the list comes newest first, so the one at
 * `index` is drop `total - index`. `total` is what the server says the list holds; until it answers, the pictures
 * already loaded are the floor.
 */
export function dropNumber(index: number, total: number, loaded: number): number {
  return Math.max(total, loaded) - index;
}

/** The drop numbers of the chosen pictures, in the order they hang. */
export function chosenDropNumbers(
  items: readonly { readonly id: string }[],
  chosen: ReadonlySet<string>,
  total: number,
): number[] {
  return items.flatMap((item, index) => (chosen.has(item.id) ? [dropNumber(index, total, items.length)] : []));
}

/** Three digits at least, so a short wall and a long one read alike: 7 is 007. */
export function padCount(n: number): string {
  return String(n).padStart(3, '0');
}

/** № 025, or a strip of them: № 025 · 023 · 021. */
export function formatDropNo(...numbers: readonly number[]): string {
  return `№ ${numbers.map(padCount).join(' · ')}`;
}

/** A run of drops, as a catalogue gives one: № 001 — 025; a run of one is just its number. */
export function formatDropRange(first: number, last: number): string {
  return first >= last ? formatDropNo(first) : `${formatDropNo(first)} — ${padCount(last)}`;
}

/** The day a drop was kept, typed like a label on the back of a print: 2026.12.17. */
export function formatDropDate(epochMs: number): string {
  const date = new Date(epochMs);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}.${two(date.getMonth() + 1)}.${two(date.getDate())}`;
}

/** The number as it is seen, in the data voice, with plain words for a screen reader. */
export function DropNo({
  n,
  from,
  said,
  testId,
}: {
  readonly n: number;
  /** Given, the number reads as the run from it to n: № 001 — 025. */
  readonly from?: number;
  readonly said: string;
  readonly testId?: string;
}) {
  return (
    <i className="sz-no" data-testid={testId}>
      <span aria-hidden="true">{from === undefined ? formatDropNo(n) : formatDropRange(from, n)}</span>
      <span className="sr-only">{said}</span>
    </i>
  );
}
