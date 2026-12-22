export type Position = { line: number; character: number };
export type TextEdit = { start: Position; end: Position; newText: string };

/** Applies a language server's edits, which all refer to the text as it was. */
export function applyEdits(content: string, edits: TextEdit[]) {
  // The server does not count a byte order mark.
  const bom = content.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = content.slice(bom.length);
  const lines = [0];
  for (const match of text.matchAll(/\r\n|\r|\n/g)) lines.push(match.index + match[0].length);
  const offset = ({ line, character }: Position) => {
    if (line >= lines.length) throw new Error("The file no longer matches. Try again.");
    return Math.min(lines[line] + character, text.length);
  };
  let result = text;
  const ordered = edits.map((edit) => ({ from: offset(edit.start), to: offset(edit.end), text: edit.newText }))
    .sort((a, b) => b.from - a.from);
  for (const edit of ordered) result = result.slice(0, edit.from) + edit.text + result.slice(edit.to);
  return bom + result;
}
