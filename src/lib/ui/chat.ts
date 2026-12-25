/** How chat events read to a person. */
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
  web_search: ["Search the web for", "query"],
  web_fetch: ["Read", "url"],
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
