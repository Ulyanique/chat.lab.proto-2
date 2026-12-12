const STOP = new Set(
  "the a an and or of to in on at is are was were be it this that for with as by from что это как и в на не я мы вы он она они с по к у о из за для то но а или".split(" "),
);

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) ?? []).filter((t) => !STOP.has(t));
}

/** Share of query tokens present in the target (prefix match tolerates word endings). */
export function keywordScore(query: string, target: string): number {
  const q = tokenize(query);
  if (!q.length) return 0;
  const t = tokenize(target);
  const hit = q.filter((w) => {
    const stem = w.length > 5 ? w.slice(0, w.length - 2) : w;
    return t.some((x) => x.startsWith(stem) || stem.startsWith(x));
  }).length;
  return hit / q.length;
}

export const approxTokens = (s: string) => Math.ceil(s.length / 3.6);

export function normalize(s: string) {
  return s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
}
