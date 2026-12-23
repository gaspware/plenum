import { describe, expect, it } from "vitest";

import { nextStep, type Status } from "./publish";

const status: Status = {
  head: "h", ahead: 0, behind: 0, unpushed: 0, diverged: false, files: [], merging: false, commits: [],
  baseBranch: "main", branch: "plenum/x", pushed: false, pullRequest: null,
};
const open = { url: "u", number: 3, state: "open" as const, draft: false, sha: "h" };

describe("nextStep", () => {
  it("follows the open pull request's checks", () => {
    const at = { ...status, ahead: 1, pushed: true, pullRequest: open };
    const pull = { checks: "passed" as const, mergeable: true, blocked: false };
    expect(nextStep(at, pull).action).toBe("merge");
    expect(nextStep(at, { ...pull, blocked: true }).action).toBe("view");
    expect(nextStep(at, { ...pull, checks: "failed" }).headline).toBe("Checks failed");
    expect(nextStep(at, { ...pull, checks: "running" }).action).toBe("view");
  });

  it("offers only what can work", () => {
    const actions = (changes: Partial<Status>) => nextStep({ ...status, ...changes }).action;
    expect(actions({})).toBeNull();
    // Pushed with nothing on it, as before this check: no pull request is offered.
    expect(actions({ pushed: true })).toBeNull();
    expect(actions({ files: [{ path: "a", status: "new" }] })).toBe("ship");
    expect(actions({ ahead: 1, unpushed: 1 })).toBe("push");
    expect(actions({ ahead: 1, pushed: true })).toBe("open");
    expect(actions({ ahead: 1, pushed: true, pullRequest: open })).toBe("view");
    expect(actions({ pushed: true, pullRequest: { ...open, state: "merged" } })).toBe("fresh");
    expect(actions({ ahead: 1, pushed: true, pullRequest: { ...open, state: "merged", sha: "old" } })).toBe("open");
    expect(actions({ diverged: true, ahead: 1 })).toBeNull();
    expect(actions({ merging: true, files: [{ path: "a", status: "conflict" }] })).toBe("finish");
  });
});
