// Little room, the most relevant first (README.md, „Wenig Platz“): of `items` the `capacity` with the highest
// `relevance` stay, in their own order, so a chart or a list keeps reading as before; the rest is counted, for a
// „+N weitere“ that opens all of them. Equal relevance keeps the earlier item.
export function fitToSpace<T>(items: T[], capacity: number, relevance: (item: T) => number): { shown: T[]; hidden: number } {
  if (items.length <= capacity) return { shown: items, hidden: 0 };
  const kept = new Set(
    items
      .map((item, at) => ({ at, score: relevance(item) }))
      .sort((left, right) => right.score - left.score || left.at - right.at)
      .slice(0, Math.max(0, capacity))
      .map(({ at }) => at),
  );
  const shown = items.filter((_, at) => kept.has(at));
  return { shown, hidden: items.length - shown.length };
}
