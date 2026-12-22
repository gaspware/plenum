/** Newest first, without repeats. */
export const remember = (list: string[], item: string, max: number) =>
  [item, ...list.filter((other) => other !== item)].slice(0, max);

/** File names that contain the query come first, then paths that contain its letters in order. */
export function findFiles(paths: string[], query: string, max = 50) {
  const needle = query.trim().toLowerCase();
  const ranked: { path: string; rank: number }[] = [];
  for (const path of paths) {
    const lower = path.toLowerCase();
    const name = lower.slice(lower.lastIndexOf("/") + 1);
    let at = 0;
    const inOrder = () => [...needle].every((letter) => (at = lower.indexOf(letter, at) + 1) > 0);
    const rank = name.startsWith(needle) ? 0 : name.includes(needle) ? 1 : lower.includes(needle) ? 2 : inOrder() ? 3 : -1;
    if (rank >= 0) ranked.push({ path, rank });
  }
  return ranked
    .sort((a, b) => a.rank - b.rank || a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, max)
    .map((entry) => entry.path);
}
