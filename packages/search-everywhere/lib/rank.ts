import { key, matchRanges, type SearchResult } from "./model.ts";
export const defaultDemotePaths = ["**/build/**", "**/generated/**", "**/.gradle/**"];
export function demoted(path: string, patterns: string[]): boolean {
  return patterns.some(pattern => {
    const re = pattern.split("**").map(part => part.split("*").map(x => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")).join(".*");
    return new RegExp("^" + re + "$").test(path);
  });
}

export function quality(text: string, query: string): number {
  const t = text.toLowerCase();
  const q = query.toLowerCase();
  if (!q || t === q) return 0;
  if (t.startsWith(q)) return 1;
  if (t.includes(q)) return 2;
  return matchRanges(text, query).length ? 3 : 4;
}

export function rank(results: SearchResult[], query: string, patterns: string[], limit: number): SearchResult[] {
  const unique = new Map<string, SearchResult>();
  for (const r of results) unique.set(key(r), {
    ...r,
    matches: {
      name: matchRanges(r.name, query),
      snippet: r.matches?.snippet || []
    }
  });
  const kind = {
    file: 0,
    symbol: 1,
    content: 2
  };
  return [...unique.values()].sort((a, b) => {
    const demotion = Number(demoted(a.path, patterns)) - Number(demoted(b.path, patterns));
    if (demotion) return demotion;
    const matchQuality = quality(a.kind === "content" ? a.snippet || "" : a.name, query) - quality(b.kind === "content" ? b.snippet || "" : b.name, query);
    if (matchQuality) return matchQuality;
    const kindOrder = kind[a.kind] - kind[b.kind];
    if (kindOrder) return kindOrder;
    return key(a).localeCompare(key(b));
  }).slice(0, limit);
}
