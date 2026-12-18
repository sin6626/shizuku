/**
 * Every picture on a wall has a drop number, counted from the oldest one: the list comes newest first, so the one at
 * `index` of `total` is drop `total - index`.
 */
export function dropNumber(total: number, index: number): number {
  return total - index;
}

/** № 025, or a strip of them: № 025 · 023 · 021. Three digits at least, so a short wall and a long one read alike. */
export function formatDropNo(...numbers: readonly number[]): string {
  return `№ ${numbers.map((n) => String(n).padStart(3, '0')).join(' · ')}`;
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
  said,
  testId,
}: {
  readonly n: number;
  readonly said: string;
  readonly testId?: string;
}) {
  return (
    <i className="sz-no" data-testid={testId}>
      <span aria-hidden="true">{formatDropNo(n)}</span>
      <span className="sr-only">{said}</span>
    </i>
  );
}
