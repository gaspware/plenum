import { afterEach, describe, expect, it, vi } from "vitest";

import { deleteMergedBranch, listBranches, listChecks } from "./github-hub";

const hub = { token: "t", repository: "ada/app" };
const calls: string[] = [];

/** Answers GitHub's API by path. */
function github(answers: Record<string, unknown>) {
  calls.length = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = url.replace("https://api.github.com/repos/ada/app", "").split("?")[0];
    calls.push(`${init.method ?? "GET"} ${path}`);
    return Response.json(answers[path] ?? {});
  });
}

afterEach(() => vi.unstubAllGlobals());

const branches = {
  "": { default_branch: "main" },
  "/branches": [
    { name: "main", commit: { sha: "m" }, protected: true },
    { name: "done", commit: { sha: "a" } },
    { name: "moved-on", commit: { sha: "c" } },
  ],
  "/pulls": [
    { head: { ref: "done", sha: "a" }, merged_at: "2026-01-01" },
    { head: { ref: "moved-on", sha: "b" }, merged_at: "2026-01-01" },
  ],
};

describe("github hub", () => {
  it("deletes only a branch with nothing beyond its merged pull request", async () => {
    github(branches);
    expect((await listBranches(hub)).map((b: { merged: boolean }) => b.merged)).toEqual([false, true, false]);
    await expect(deleteMergedBranch(hub, "moved-on")).rejects.toThrow("not a merged branch");
    await expect(deleteMergedBranch(hub, "main")).rejects.toThrow("not a merged branch");
    expect(calls.filter((c) => c.startsWith("DELETE"))).toEqual([]);
    await deleteMergedBranch(hub, "done");
    expect(calls).toContain("DELETE /git/refs/heads/done");
  });

  it("reads check runs and commit statuses as one list", async () => {
    github({
      "/commits/h/check-runs": { check_runs: [{
        id: 5, name: "test", status: "completed", conclusion: "failure", app: { slug: "github-actions" },
        details_url: "https://github.com/ada/app/actions/runs/9/job/5",
      }] },
      "/commits/h/status": { statuses: [{ context: "deploy", state: "pending" }] },
    });
    expect(await listChecks(hub, "h")).toMatchObject([
      { name: "test", state: "failed", job: 5, run: 9 },
      { name: "deploy", state: "running", job: null },
    ]);
  });
});
