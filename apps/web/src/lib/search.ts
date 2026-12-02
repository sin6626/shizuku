export interface ParsedPublicSearch {
  readonly q?: string;
  readonly tag?: string;
}

/**
 * Parses public search box input supporting free-text `q` and `#tag` tokens.
 * Example: "#cobalt 蓝白" -> { tag: "cobalt", q: "蓝白" }.
 */
export function parsePublicSearchInput(raw: string): ParsedPublicSearch {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {};
  }

  const tokens = trimmed.split(/\s+/);
  let tag: string | undefined;
  const queryParts: string[] = [];

  for (const token of tokens) {
    if (token.startsWith('#') && token.length > 1 && tag === undefined) {
      const candidate = token.slice(1).trim();
      if (candidate.length > 0) {
        tag = candidate;
        continue;
      }
    }
    queryParts.push(token);
  }

  const q = queryParts.join(' ').trim();
  return {
    ...(q.length > 0 ? { q } : {}),
    ...(tag !== undefined ? { tag } : {}),
  };
}

export function formatPublicSearchInput(params: ParsedPublicSearch): string {
  const parts: string[] = [];
  if (params.tag && params.tag.trim().length > 0) {
    parts.push(`#${params.tag.trim()}`);
  }
  if (params.q && params.q.trim().length > 0) {
    parts.push(params.q.trim());
  }
  return parts.join(' ');
}
