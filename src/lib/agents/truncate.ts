const MAX_LINE = 500;

const clip = (line: string) => (line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}…` : line);

/** A numbered line window of a file. `start` is 1-based. */
export function fileWindow(content: string, start = 1, limit = 200) {
  const lines = content.split("\n");
  const from = Math.max(1, start);
  const window = lines.slice(from - 1, from - 1 + limit).map((line, i) => `${from + i}: ${clip(line)}`);
  if (window.length < lines.length) window.push(`[${window.length} of ${lines.length} lines shown]`);
  return window.join("\n");
}

/** Matching lines with a little context. `path:line:` marks a match, `path-line-` its context. */
export function searchFile(path: string, content: string, pattern: RegExp, context = 2, maxMatches = 50) {
  const lines = content.split("\n");
  const test = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ""));
  const matches = lines.flatMap((line, i) => (test.test(line) ? [i] : []));
  const shown = new Set<number>();
  for (const match of matches.slice(0, maxMatches)) {
    for (let i = Math.max(0, match - context); i <= Math.min(lines.length - 1, match + context); i++) shown.add(i);
  }
  const hit = new Set(matches);
  const out = [...shown].sort((a, b) => a - b).map((i) => {
    const mark = hit.has(i) ? ":" : "-";
    return `${path}${mark}${i + 1}${mark}${clip(lines[i])}`;
  });
  if (matches.length > maxMatches) out.push(`[${matches.length - maxMatches} more matches not shown]`);
  return out.join("\n");
}

/** Keeps the head and the tail and drops the middle. */
export function headTail(output: string, max = 8_000) {
  if (output.length <= max) return output;
  const half = Math.floor(max / 2);
  return `${output.slice(0, half)}\n[${output.length - half * 2} characters dropped]\n${output.slice(-half)}`;
}

/** Cap on a sub-agent summary before it joins the orchestrator prompt. */
export function capSummary(summary: string, max = 4_000) {
  return summary.length <= max ? summary : `${summary.slice(0, max)}\n[summary truncated]`;
}
