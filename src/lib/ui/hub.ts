/** What the GitHub view shows. Shared by the server and the page. */
export type CheckState = "running" | "failed" | "passed";
export type Check = { name: string; state: CheckState; url: string | null; job: number | null; run: number | null };
export type Comment = { author: string; body: string; date: string; kind: string };
export type IssueSummary = {
  number: number; title: string; author: string; state: string; updated: string; labels: string[];
};
export type Issue = IssueSummary & {
  body: string; url: string; assignees: string[]; comments: Comment[]; allLabels: string[]; allAssignees: string[];
};
export type PullSummary = {
  number: number; title: string; author: string; draft: boolean; updated: string;
  state: "open" | "closed" | "merged"; branch: string; base: string;
};
export type Pull = PullSummary & {
  body: string; url: string; sha: string;
  /** Null while GitHub is still working it out. */
  mergeable: boolean | null;
  blocked: boolean;
  mine: boolean;
  methods: ("merge" | "squash" | "rebase")[];
  files: { path: string; status: string; additions: number; deletions: number; patch: string }[];
  comments: Comment[];
  checks: Check[];
};
export type Branch = { name: string; isDefault: boolean; protected: boolean; merged: boolean };

/** The checks as one: any failure wins, then anything still running. Null without checks. */
export function overall(checks: { state: CheckState }[]): CheckState | null {
  if (checks.some((c) => c.state === "failed")) return "failed";
  if (checks.some((c) => c.state === "running")) return "running";
  return checks.length ? "passed" : null;
}
