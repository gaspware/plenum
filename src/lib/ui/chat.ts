/** How chat events read to a person. */
export type Part = { code: boolean; text: string };

/** Splits a message into prose and fenced code. An unclosed fence is still code. */
export function splitCode(message: string): Part[] {
  const parts: Part[] = [];
  const fence = /^(`{3,})[^\n]*\n([\s\S]*?)(?:\n\1[ \t]*$|(?![\s\S]))/gm;
  let end = 0;
  const prose = (to: number) => {
    const text = message.slice(end, to).replace(/^\n+|\n+$/g, "");
    if (text) parts.push({ code: false, text });
  };
  for (const match of message.matchAll(fence)) {
    prose(match.index);
    parts.push({ code: true, text: match[2] });
    end = match.index + match[0].length;
  }
  prose(message.length);
  return parts;
}

const VERBS: Record<string, [verb: string, key?: string]> = {
  list: ["List", "path"],
  read: ["Read", "path"],
  search: ["Search for", "pattern"],
  git_status: ["Check git status"],
  git_diff: ["Review the changes"],
  edit: ["Edit", "path"],
  write: ["Write", "path"],
  shell: ["Run", "command"],
  delegate: ["Ask", "agent"],
  remember: ["Save a note:", "note"],
};

function browserLabel(input: string) {
  try {
    const { action, url, text, key, direction } = JSON.parse(input) as Record<string, string | undefined>;
    const labels: Record<string, string> = {
      open: `Open ${url || "/"} in the browser`, click: "Click in the browser", type: `Type “${text}”`,
      press: `Press ${key}`, scroll: `Scroll ${direction || "down"}`, read: "Read the page", screenshot: "Take a screenshot",
    };
    return labels[action ?? ""] ?? "Use the browser";
  } catch {
    return "Use the browser";
  }
}

/** One line for a tool call. `input` is JSON, possibly cut off; then it is shown as it is. */
export function toolLabel(tool: string, input: string) {
  if (tool === "browser") return browserLabel(input);
  const [verb, key] = VERBS[tool] ?? [tool];
  if (!key) return verb;
  try {
    const value = (JSON.parse(input) as Record<string, unknown>)[key];
    return typeof value === "string" ? `${verb} ${value}` : verb;
  } catch {
    return `${verb} ${input}`;
  }
}
