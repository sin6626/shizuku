import type { AdminMediaDTO } from '@shizuku/shared';

export interface SearchHit {
  readonly field: '图内文字' | '标题' | '备注' | '标签' | null;
  readonly before: string;
  readonly match: string;
  readonly after: string;
}

const CONTEXT_BEFORE = 10;
const CONTEXT_AFTER = 40;

/** Finds where a library search matched, so the result can show the words instead of just the picture. */
export function findSearchHit(
  item: Pick<AdminMediaDTO, 'ocrText' | 'title' | 'note' | 'tags'>,
  query: string,
): SearchHit {
  const needle = query.trim().toLowerCase();
  const fields = [
    ['图内文字', item.ocrText],
    ['标题', item.title ?? ''],
    ['备注', item.note ?? ''],
    ['标签', item.tags.join('  ')],
  ] as const;

  for (const [field, raw] of fields) {
    const text = raw.replace(/\s+/g, ' ').trim();
    const at = needle ? text.toLowerCase().indexOf(needle) : -1;
    if (at >= 0) {
      const from = Math.max(0, at - CONTEXT_BEFORE);
      const end = at + needle.length;
      return {
        field,
        before: (from > 0 ? '…' : '') + text.slice(from, at),
        match: text.slice(at, end),
        after: text.slice(end, end + CONTEXT_AFTER) + (end + CONTEXT_AFTER < text.length ? '…' : ''),
      };
    }
  }
  // Full-text search can match split words that no single field contains verbatim.
  return { field: null, before: item.title ?? '', match: '', after: '' };
}
