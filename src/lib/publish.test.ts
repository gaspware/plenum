import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";

import { ChangesError, commitChanges, type ChangesSandbox } from "./changes";
import type { PublishClient, PullRequest } from "./github-app";
import { branchStatus, openPullRequest, pushBranch, startFresh, updateBranch, type PublishDeps } from "./publish";
import type { GitCommand } from "@/sandbox/clone";

vi.mock("@/lib/auth/tokens", () => ({ getUserToken: async () => "user-token" }));

let root: string, work: string, remote: string, upstream: string;
let defaultBranch: string;
let pull: PullRequest | null;
const project = { id: "00000000-0000-4000-8000-000000000001", userId: "u1", repository: "ada/app", baseBranch: "main", workingBranch: "plenum/x" };
const author = { name: "Ada", email: "ada@example.com" };

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
const commit = (cwd: string, file: string, text: string) => {
  writeFileSync(path.join(cwd, file), text);
  git(cwd, "add", "-A");
  git(cwd, "commit", "--quiet", "-m", file);
};

const spawn = (command: string, args: string[], input?: string | Buffer) => {
  const result = spawnSync(command, args, { cwd: work, input });
  return { exitCode: result.status!, stdout: result.stdout, stderr: result.stderr, truncated: false, timedOut: false };
};
const sandbox: ChangesSandbox = {
  ensure: async () => {},
  exec: async (_, [command, ...args], options) => spawn(command, args, options?.stdin),
};

const app: PublishClient = {
  listRepositories: async () => [{ id: 1, installationId: 2, fullName: "ada/app", defaultBranch, private: false, pushedAt: null }],
  createCloneToken: async () => "read-token",
  createPushToken: async () => "write-token",
  revokeToken: vi.fn(async () => {}),
  findPullRequest: async () => pull,
  branchHead: async () => {
    const out = spawnSync("git", ["rev-parse", "--verify", "--quiet", "refs/heads/plenum/x"], { cwd: remote, encoding: "utf8" });
    return out.stdout.trim() || null;
  },
  deleteBranch: async () => void git(remote, "branch", "-D", project.workingBranch),
  createPullRequest: vi.fn(async () => "https://github.com/ada/app/pull/1"),
};

/** Runs the real scripts here, with the local bare repository standing in for GitHub. */
const deps = {
  db: {} as Db,
  github: {},
  app,
  sandbox,
  git: async ({ script, args: [, ...args], token }: GitCommand) => spawn("sh", ["-c", script, "git", remote, ...args], `${token}\n`),
} as unknown as PublishDeps;

beforeAll(async () => {
  const db = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(db, { migrationsFolder: "drizzle" });
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
  await db.insert(schema.projects).values({ ...project, userId: user.id });
  deps.db = db;
});

beforeEach(() => {
  defaultBranch = "main";
  pull = null;
  root = mkdtempSync(path.join(tmpdir(), "publish-"));
  [remote, upstream, work] = ["remote", "upstream", "work"].map((name) => path.join(root, name));
  git(root, "init", "--quiet", "--bare", "-b", "main", remote);
  git(root, "clone", "--quiet", remote, upstream);
  git(upstream, "switch", "--quiet", "-c", "main");
  commit(upstream, "a.txt", "one\n");
  git(upstream, "push", "--quiet", "origin", "main");
  git(root, "clone", "--quiet", remote, work);
  git(work, "switch", "--quiet", "-c", project.workingBranch);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const advanceBase = (file: string, text: string) => {
  commit(upstream, file, text);
  git(upstream, "push", "--quiet", "origin", "main");
};

describe("publish", () => {
  it("pushes the working branch, ignoring the workspace's config and hooks", async () => {
    commit(work, "b.txt", "two\n");
    git(work, "config", `url.${root}/elsewhere.insteadOf`, remote);
    writeFileSync(path.join(work, ".git/hooks/pre-push"), "#!/bin/sh\ntouch ran\n", { mode: 0o755 });
    await pushBranch(deps, project);
    expect(git(remote, "rev-parse", project.workingBranch)).toBe(git(work, "rev-parse", "HEAD"));
    expect(existsSync(path.join(work, "ran"))).toBe(false);
    expect(app.revokeToken).toHaveBeenCalledWith("write-token");
    expect(await deps.db.select().from(schema.agentCommits)).toMatchObject([
      { sha: git(work, "rev-parse", "HEAD"), branch: project.workingBranch, attempt: 0 },
    ]);
  });

  it("rejects a push to the default branch", async () => {
    defaultBranch = project.workingBranch;
    commit(work, "b.txt", "two\n");
    await expect(pushBranch(deps, project)).rejects.toThrow("default branch");
    expect(git(remote, "branch", "--list", project.workingBranch)).toBe("");
  });

  it("shows how far behind the branch is and updates it, keeping uncommitted changes", async () => {
    advanceBase("c.txt", "three\n");
    writeFileSync(path.join(work, "a.txt"), "edited\n");
    expect(await branchStatus(deps, project)).toMatchObject({ behind: 1, files: [{ path: "a.txt" }] });
    await expect(updateBranch(deps, project, author, false)).rejects.toThrow(ChangesError);
    expect(await updateBranch(deps, project, author, true)).toEqual({ conflicts: false });
    expect(readFileSync(path.join(work, "a.txt"), "utf8")).toBe("edited\n");
    expect(existsSync(path.join(work, "c.txt"))).toBe(true);
  });

  it("leaves the branch as it was when the merge conflicts", async () => {
    advanceBase("a.txt", "theirs\n");
    commit(work, "a.txt", "ours\n");
    writeFileSync(path.join(work, "new.txt"), "keep\n");
    const head = git(work, "rev-parse", "HEAD");
    await expect(updateBranch(deps, project, author, true)).rejects.toThrow("nothing changed");
    expect(git(work, "rev-parse", "HEAD")).toBe(head);
    expect(git(work, "status", "--porcelain")).toBe("?? new.txt");
  });

  it("refuses to push a branch with nothing on it", async () => {
    await expect(pushBranch(deps, project)).rejects.toThrow("nothing to push");
    expect(git(remote, "branch", "--list", project.workingBranch)).toBe("");
  });

  it("says what is changed, committed and pushed", async () => {
    commit(work, "b.txt", "two\n");
    await pushBranch(deps, project);
    commit(work, "c.txt", "three\n");
    writeFileSync(path.join(work, "a.txt"), "edited\n");
    expect(await branchStatus(deps, project)).toMatchObject({
      ahead: 2, unpushed: 1, behind: 0, diverged: false, pushed: true, merging: false,
      files: [{ path: "a.txt", status: "changed" }],
      commits: [{ subject: "c.txt", pushed: false }, { subject: "b.txt", pushed: true }],
    });
  });

  it("starts fresh after a merge, removing the merged branch", async () => {
    commit(work, "b.txt", "two\n");
    await pushBranch(deps, project);
    await expect(startFresh(deps, project)).rejects.toThrow("not merged");
    advanceBase("b.txt", "two\n");
    pull = { url: "u", number: 1, state: "merged", draft: false, sha: git(work, "rev-parse", "HEAD") };
    await startFresh(deps, project);
    expect(git(work, "rev-parse", "HEAD")).toBe(git(remote, "rev-parse", "main"));
    expect(git(remote, "branch", "--list", project.workingBranch)).toBe("");
  });

  it("keeps conflict markers when they are to be resolved", async () => {
    advanceBase("a.txt", "theirs\n");
    commit(work, "a.txt", "ours\n");
    expect(await updateBranch(deps, project, author, false, true)).toEqual({ conflicts: true, files: ["a.txt"] });
    expect(await branchStatus(deps, project)).toMatchObject({ merging: true, files: [{ path: "a.txt", status: "conflict" }] });
    await expect(commitChanges(sandbox, project, author, "merge")).rejects.toThrow("Resolve the conflicts");
    writeFileSync(path.join(work, "a.txt"), "both\n");
    await commitChanges(sandbox, project, author, "merge");
    expect(await branchStatus(deps, project)).toMatchObject({ merging: false, behind: 0, files: [] });
  });

  it("opens a pull request from the working branch into the base branch", async () => {
    await openPullRequest(deps, project, "Title", "");
    expect(app.createPullRequest).toHaveBeenCalledWith("user-token", "ada/app", {
      head: "plenum/x", base: "main", title: "Title", body: "",
    });
  });
});
