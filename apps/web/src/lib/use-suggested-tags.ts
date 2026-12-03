import { useRef } from 'react';

const MAX_TAGS = 8;

/** The most used tags among pictures already loaded. Kept from the unfiltered wall while a filter is on. */
export function useSuggestedTags(
  items: readonly { readonly tags: readonly string[] }[],
  filtered: boolean,
): readonly string[] {
  const kept = useRef<readonly string[]>([]);
  if (!filtered || kept.current.length === 0) {
    const counts = new Map<string, number>();
    for (const tag of items.flatMap((item) => item.tags)) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    kept.current = [...counts]
      .sort((a, z) => z[1] - a[1])
      .slice(0, MAX_TAGS)
      .map(([tag]) => tag);
  }
  return kept.current;
}
