/** What a SKILL.md may be. Also used in the browser. */
export const MAX_SKILL = 20_000;
export const MAX_SKILLS = 30;
export const MAX_DESCRIPTION = 300;

export type Skill = { name: string; description: string; body: string; source: "account" | "repository" | "plugin" };

/** A `name` and a `description` in front matter, then the instructions. Null if either is missing. */
export function parseSkill(content: string, fallbackName = ""): Omit<Skill, "source"> | null {
  const found = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(content.replace(/^\uFEFF/, ""));
  if (!found) return null;
  const lines = found[1].split(/\r?\n/);
  const value = (key: string) => {
    const at = lines.findIndex((line) => line.startsWith(`${key}:`));
    if (at < 0) return "";
    let text = lines[at].slice(key.length + 1).trim();
    // A folded or indented value continues on the lines below.
    if (/^[>|]?-?$/.test(text)) {
      const rest = lines.slice(at + 1);
      const end = rest.findIndex((line) => line && !/^\s/.test(line));
      text = rest.slice(0, end < 0 ? rest.length : end).map((line) => line.trim()).join(" ").trim();
    }
    return text.replace(/^(["'])(.*)\1$/, "$2");
  };
  const name = (value("name") || fallbackName).toLowerCase().replace(/\s+/g, "-").slice(0, 64);
  const description = value("description").slice(0, MAX_DESCRIPTION);
  const body = found[2].trim();
  return /^[a-z0-9][a-z0-9._-]*$/.test(name) && description && body ? { name, description, body } : null;
}
