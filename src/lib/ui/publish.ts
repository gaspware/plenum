import type { CheckState } from "./hub";

/** Where a task's work is, and the one thing to do next. */
export type Status = {
  head: string;
  ahead: number;
  behind: number;
  unpushed: number;
  diverged: boolean;
  files: { path: string; status: string; from?: string }[];
  merging: boolean;
  commits: { sha: string; subject: string; date: string; pushed: boolean }[];
  baseBranch: string;
  branch: string;
  pushed: boolean;
  pullRequest: { url: string; number: number; state: "open" | "merged" | "closed"; draft: boolean; sha: string } | null;
};

export const STEPS = ["Changed", "Committed", "Pushed", "Pull request", "Merged"] as const;

export type NextStep = {
  /** The reached step in STEPS; -1 when there is no work yet. */
  step: number;
  headline: string;
  detail: string;
  action: "ship" | "push" | "open" | "view" | "merge" | "fresh" | "finish" | null;
  label: string;
};

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What GitHub says about the open pull request, once it has been asked. */
export type OpenPull = { checks: CheckState | null; mergeable: boolean | null; blocked: boolean };

export function nextStep(status: Status, pull?: OpenPull): NextStep {
  const { files, merging, diverged, unpushed, ahead, pushed, pullRequest, head, baseBranch } = status;
  const open = pullRequest?.state === "open";
  const merged = pullRequest?.state === "merged" && pullRequest.sha === head;
  const next = (step: number, headline: string, detail: string, action: NextStep["action"], label = "") =>
    ({ step, headline, detail, action, label });

  if (merging) {
    return next(0, "A merge needs finishing", `Resolve the conflicts with ${baseBranch}, then finish the merge.`, "finish", "Finish merge");
  }
  if (diverged) {
    return next(1, "GitHub has commits this task does not have",
      "Someone else pushed to this branch. Start a new task to work from it, so nothing is overwritten.", null);
  }
  if (files.length) {
    return next(0, `${count(files.length, "file")} changed`,
      open ? `Commit and push to add them to pull request #${pullRequest.number}.` : "Commit, push and open a pull request in one go.",
      "ship", open ? "Commit and push" : "Ship it");
  }
  if (merged) {
    return next(4, `Merged into ${baseBranch}`, "Start fresh to keep working in this task.", "fresh", `Start fresh from ${baseBranch}`);
  }
  if (ahead === 0) return next(-1, "Nothing to publish yet", "Changes made by you or the agents show up here.", null);
  if (unpushed > 0 || !pushed) {
    const commits = count(unpushed || ahead, "commit");
    return open
      ? next(1, `${commits} to push`, `They are added to pull request #${pullRequest.number}.`, "push", "Push")
      : next(1, `${commits} to push`, "Push them and open a pull request.", "push", "Push and open pull request");
  }
  if (open && pull && !pullRequest.draft) {
    const name = `Pull request #${pullRequest.number}`;
    if (pull.checks === "failed") return next(3, "Checks failed", `${name}. Fix them before merging.`, null);
    if (pull.checks === "running") return next(3, "Waiting for checks", `${name} is open.`, "view", "View pull request");
    if (pull.mergeable && !pull.blocked) {
      return next(3, pull.checks ? "All checks passed" : "Ready to merge", `${name} can be merged.`, "merge", `Merge into ${baseBranch}`);
    }
  }
  if (open) {
    return next(3, `Pull request #${pullRequest.number} is ${pullRequest.draft ? "a draft" : "open"}`,
      "Review and merge it on GitHub.", "view", "View pull request");
  }
  return next(2, "Ready for a pull request",
    pullRequest?.state === "closed" ? `Pull request #${pullRequest.number} was closed without merging.` : "Everything is pushed.",
    "open", "Open pull request");
}
