/** Version numbers, changelog and version files. Pure. */

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

export const isVersion = (value: string) => VERSION.test(value) && !value.startsWith("v");

const parts = (tag: string) => VERSION.exec(tag)!.slice(1, 4).map(Number);
const compare = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)];
  const i = x.findIndex((n, j) => n !== y[j]);
  if (i >= 0) return x[i] - y[i];
  // 1.0.0-rc.1 comes before 1.0.0.
  return Number(!VERSION.exec(a)![4]) - Number(!VERSION.exec(b)![4]);
};

/** The tag of the highest version, or null. Tags that are not versions are ignored. */
export const latestTag = (tags: string[]) => tags.filter((t) => VERSION.test(t)).sort(compare).at(-1) ?? null;

export type Bump = "major" | "minor" | "patch";

export function bump(tag: string | null, part: Bump) {
  if (!tag) return "0.1.0";
  const [major, minor, patch] = parts(tag);
  if (part === "major") return `${major + 1}.0.0`;
  return part === "minor" ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

export const suggestedBump = (messages: string[]): Bump => (messages.some((m) => /^feat(\(.*\))?!?:/i.test(m)) ? "minor" : "patch");

/** One line per change. A merged pull request is named by its title; other merges say nothing. */
export function commitNotes(messages: string[]) {
  const lines = messages.flatMap((message) => {
    const [subject, ...rest] = message.split("\n");
    const merged = /^Merge pull request #(\d+) /.exec(subject);
    if (merged) {
      const title = rest.find((line) => line.trim());
      return title ? [`- ${title.trim()} (#${merged[1]})`] : [];
    }
    return /^Merge\b/.test(subject) || !subject.trim() ? [] : [`- ${subject.trim()}`];
  });
  return [...new Set(lines)].join("\n");
}

/** The `## …` sections of a changelog. */
function sections(changelog: string) {
  const starts = [...changelog.matchAll(/^## .*$/gm)];
  return starts.map((found, i) => {
    const end = starts[i + 1]?.index ?? changelog.length;
    const body = changelog.slice(found.index + found[0].length, end);
    return { title: found[0].slice(3).trim(), start: found.index, end, body: body.trim() };
  });
}

const named = (title: string, version: string) => title.replace(/^\[?v?/, "").split(/[\]\s]/)[0] === version;
const unreleased = (title: string) => /^\[?unreleased\b/i.test(title);

/** What the changelog already says about the next release, or null. */
export const unreleasedNotes = (changelog: string) => sections(changelog).find((s) => unreleased(s.title))?.body || null;

/** The changelog with this version's section: in place of "Unreleased" or an earlier try, else on top. */
export function addToChangelog(changelog: string, version: string, date: string, notes: string) {
  const section = `## ${version} - ${date}\n\n${notes.trim()}\n\n`;
  const all = sections(changelog);
  const same = all.find((s) => named(s.title, version)) ?? all.find((s) => unreleased(s.title));
  if (same) return `${changelog.slice(0, same.start)}${section}${changelog.slice(same.end)}`.trimEnd() + "\n";
  const at = all[0]?.start;
  if (at !== undefined) return changelog.slice(0, at) + section + changelog.slice(at);
  return `${changelog.trim() || "# Changelog"}\n\n${section}`.trimEnd() + "\n";
}

export const VERSION_FILES = ["package.json", "package-lock.json", "VERSION"];

/** The file with the new version, or null when it holds none. */
export function setVersion(path: string, content: string, version: string): string | null {
  if (path === "VERSION") return `${version}\n`;
  let json;
  try {
    json = JSON.parse(content);
  } catch {
    return null;
  }
  if (typeof json?.version !== "string") return null;
  json.version = version;
  if (path === "package-lock.json" && json.packages?.[""]) json.packages[""].version = version;
  const indent = /\n([ \t]+)/.exec(content)?.[1] ?? 2;
  return JSON.stringify(json, null, indent) + (content.endsWith("\n") ? "\n" : "");
}
