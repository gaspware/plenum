/** Turns what the checks found into the Markdown that goes on the pull request. Pure. */

export type Violation = { id: string; impact: string | null; help: string; count: number };
export type Page = { requests: number; bytes: number; load: number; fcp: number; lcp: number; violations: Violation[] };
export type Report = {
  /** A measured page, or why there is none. */
  page?: Page | string;
  speed: boolean;
  accessibility: boolean;
  security?: { secrets: string[]; code?: string[]; advisories: string[]; problems: string[] };
};

const SECRETS: [string, RegExp][] = [
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["GitHub token", /\b(ghp|gho|ghs)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}/],
  ["Anthropic or OpenAI key", /\bsk-(ant-|proj-)?[A-Za-z0-9_-]{32,}/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["Slack token", /\bxox[abprs]-[0-9A-Za-z-]{20,}/],
  ["npm token", /\bnpm_[A-Za-z0-9]{36}\b/],
  ["PyPI token", /\bpypi-AgE[A-Za-z0-9_-]{50,}/],
];

/** Where added lines of a `git diff -U0` look like they hold a secret. Never the value. */
export function findSecrets(diff: string) {
  const found: string[] = [];
  let file = "";
  let line = 0;
  for (const text of diff.split("\n")) {
    const hunk = /^@@ -\S+ \+(\d+)/.exec(text);
    if (text.startsWith("+++ ")) file = text.slice(4).replace(/^b\//, "");
    else if (hunk) line = Number(hunk[1]);
    else if (text.startsWith("+")) {
      for (const [kind, pattern] of SECRETS) if (pattern.test(text)) found.push(`${kind} in ${file}:${line}`);
      line++;
    }
  }
  return found;
}

/** The vulnerable packages that `npm audit --json` or `composer audit --format=json` name. */
export function advisories(tool: "npm" | "composer", output: string): string[] | null {
  let json;
  try {
    json = JSON.parse(output);
  } catch {
    return null;
  }
  if (tool === "composer") {
    return json.advisories ? Object.keys(json.advisories).map((name) => `${name} (Composer)`) : null;
  }
  if (!json.vulnerabilities) return null;
  return Object.values(json.vulnerabilities as Record<string, { name: string; severity: string }>)
    .map((v) => `${v.name} (${v.severity}, npm)`);
}

export const START = "<!-- plenum-quality -->";
export const END = "<!-- /plenum-quality -->";

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
// Names come from the repository and its pages, so they must not mention people or open markup.
const plain = (text: string) => text.replace(/[<>`|]/g, "").replace(/@/g, "@\u200b");
const list = (items: string[]) => items.slice(0, 15).map((item) => `- ${plain(item)}`)
  .concat(items.length > 15 ? [`- and ${items.length - 15} more`] : []);

export function markdown(report: Report, sha: string) {
  const lines = [START, `### Quality checks (${sha.slice(0, 7)})`];
  const { page, security } = report;
  if (typeof page === "string") lines.push("", `Speed and accessibility did not run: ${plain(page)}`);
  else if (page) {
    if (report.speed) {
      lines.push("", "**Speed** (the preview in the sandbox)", `- First paint ${seconds(page.fcp)}, largest ${seconds(page.lcp)}, loaded ${seconds(page.load)}`,
        `- ${page.requests} requests, ${Math.round(page.bytes / 1024)} KB`);
    }
    if (report.accessibility) {
      lines.push("", `**Accessibility**: ${page.violations.length ? "" : "no problems found"}`,
        ...list(page.violations.map((v) => `${v.impact ?? "unknown"}: ${v.help} (${v.id}, ${v.count}×)`)));
    }
  }
  if (security) {
    const found = [...security.secrets, ...security.code ?? [], ...security.advisories];
    lines.push("", `**Security**: ${found.length || security.problems.length ? "" : "nothing found"}`,
      ...list(found), ...list(security.problems));
  }
  return [...lines, END].join("\n");
}

/** The description with this report in place of the last one. */
export function withReport(body: string, report: string) {
  const [from, to] = [body.indexOf(START), body.indexOf(END)];
  if (from >= 0 && to > from) return body.slice(0, from) + report + body.slice(to + END.length);
  return `${body.trimEnd()}\n\n${report}`.trimStart();
}
