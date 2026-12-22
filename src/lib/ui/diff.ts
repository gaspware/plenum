/** Turns a unified Git diff into rows for the side-by-side view. */
export type Side = { line: number; text: string; changed: boolean } | null;
export type Row = { header: string } | { left: Side; right: Side };

export function sideBySide(diff: string): Row[] {
  const rows: Row[] = [];
  let removed: Side[] = [];
  let added: Side[] = [];
  let left = 0;
  let right = 0;
  let inHunk = false;
  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      rows.push({ left: removed[i] ?? null, right: added[i] ?? null });
    }
    removed = [];
    added = [];
  };
  for (const line of diff.replace(/\n$/, "").split("\n")) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
    if (hunk) {
      flush();
      [left, right] = [Number(hunk[1]), Number(hunk[2])];
      inHunk = true;
      rows.push({ header: line });
    } else if (line.startsWith("diff --git")) {
      flush();
      inHunk = false;
      rows.push({ header: line });
    } else if (!inHunk) {
      // The "---" and "+++" names repeat the file header; keep what says more.
      if (!/^(---|\+\+\+|index) /.test(line)) rows.push({ header: line });
    } else if (line.startsWith("-")) {
      removed.push({ line: left++, text: line.slice(1), changed: true });
    } else if (line.startsWith("+")) {
      added.push({ line: right++, text: line.slice(1), changed: true });
    } else if (line.startsWith(" ")) {
      flush();
      const text = line.slice(1);
      rows.push({ left: { line: left++, text, changed: false }, right: { line: right++, text, changed: false } });
    } else {
      rows.push({ header: line }); // "\ No newline at end of file"
    }
  }
  flush();
  return rows;
}

export const anchorKey = (path: string, line: number) => `${path}:${line}`;

/** The file a `diff --git` line is about, under its new name. */
export const diffPath = (header: string) => header.match(/^diff --git .+? "?b\/(.+?)"?$/)?.[1];

/** For each line of a unified diff, the `path:line` of the new file it shows, if any. */
export function anchors(diff: string): (string | undefined)[] {
  let path: string | undefined;
  let right = 0;
  let inHunk = false;
  return diff.split("\n").map((line) => {
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (hunk) {
      right = Number(hunk[1]);
      inHunk = true;
    } else if (line.startsWith("diff --git")) {
      path = diffPath(line);
      inHunk = false;
    } else if (inHunk && path && (line.startsWith("+") || line.startsWith(" "))) {
      return anchorKey(path, right++);
    }
    return undefined;
  });
}
