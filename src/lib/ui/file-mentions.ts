/** `@path` in a chat message points the agent at a file. Only paths travel, never contents. */
export type Mention = { start: number; end: number; path: string };

export const MAX_MENTIONS = 20;

/** Punctuation that may follow a path in a sentence. */
const TRAILING = /[.,;:!?)\]}>'`]$/;

/** The mentions of files that exist, so `@types/node` or a GitHub login stays plain text. */
export function findMentions(text: string, paths: Iterable<string>): Mention[] {
  const known = new Set(paths);
  const found: Mention[] = [];
  for (const match of text.matchAll(/(?<![^\s([{])@(?:"([^"\n]+)"|([^\s"]+))/g)) {
    const [whole, quoted, bare] = match;
    let path = quoted ?? bare;
    let end = match.index + whole.length;
    while (!quoted && !known.has(path) && TRAILING.test(path)) {
      path = path.slice(0, -1);
      end -= 1;
    }
    if (known.has(path)) found.push({ start: match.index, end, path });
  }
  return found;
}

/** The mention being typed at the caret: where its `@` is, and what follows it. */
export function typedMention(text: string, caret: number) {
  const match = /(?<![^\s([{])@(?:"([^"\n]*)|([^\s"@]*(?:@[^\s"@]*)*))$/.exec(text.slice(0, caret));
  return match ? { start: match.index, query: match[1] ?? match[2] } : null;
}

/** Puts the chosen file where the typed mention was. */
export function insertMention(text: string, start: number, caret: number, path: string) {
  const mention = /[\s"]/.test(path) ? `@"${path}"` : `@${path}`;
  const after = text.slice(caret).replace(/^ /, "");
  return { text: `${text.slice(0, start)}${mention} ${after}`, caret: start + mention.length + 1 };
}

export function removeMentions(text: string, path: string, paths: Iterable<string>) {
  return findMentions(text, paths)
    .filter((m) => m.path === path)
    .reduceRight((rest, m) => rest.slice(0, m.start) + rest.slice(m.end).replace(/^ /, ""), text);
}
