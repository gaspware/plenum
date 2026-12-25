import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { changedFiles, type ChangesSandbox } from "@/lib/changes";
import { findProject, setMember } from "@/lib/projects/sharing";
import { applyUndo, closeCheckpoint, takeCheckpoint } from "@/lib/runs/checkpoints";
import { ADD_REPOSITORY_SCRIPT } from "@/sandbox/clone";

import { addRepository, canReachRepositories, inRepository, listProjectRepositories, type RepositoryDeps } from ".";

// The token stands for the user, so that the fake forge knows who asks.
vi.mock("@/lib/auth/tokens", async (original) => ({
  ...await original<typeof import("@/lib/auth/tokens")>(),
  getUserToken: async (db: Db, userId: string) =>
    (await db.select().from(schema.users).where(eq(schema.users.id, userId)))[0].login,
}));

const root = mkdtempSync(path.join(tmpdir(), "plenum-repos-"));
const workspace = path.join(root, "workspace");
const origin = path.join(root, "api");
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
const at = (file: string) => path.join(workspace, file);
const clone = () => execFileSync(
  "sh", ["-c", ADD_REPOSITORY_SCRIPT, "git", `file://${origin}`, "main", "plenum/x", "api"],
  { cwd: workspace, input: "\n\n" },
);

const sandbox: ChangesSandbox = {
  ensure: async () => {},
  exec: async (_, [command, ...args], options) => {
    const result = spawnSync(command, args, { cwd: workspace, input: options?.stdin });
    return { exitCode: result.status!, stdout: result.stdout, stderr: result.stderr, truncated: false, timedOut: false };
  },
};

let db: Db;

beforeAll(async () => {
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
  for (const dir of [workspace, origin]) {
    mkdirSync(dir);
    git(dir, "init", "--quiet", "-b", dir === origin ? "main" : "plenum/x");
    writeFileSync(path.join(dir, "a.txt"), "one\n");
    git(dir, "add", "-A");
    git(dir, "commit", "--quiet", "-m", "start");
  }
  clone();
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

it("clones beside the main repository, on the task's branch, and only once", () => {
  expect(git(at("_repos/api"), "branch", "--show-current")).toBe("plenum/x");
  writeFileSync(at("_repos/api/mine.txt"), "kept");
  clone();
  expect(existsSync(at("_repos/api/mine.txt"))).toBe(true);
  expect(git(workspace, "status", "--porcelain")).toBe("");
  rmSync(at("_repos/api/mine.txt"));
});

it("keeps each repository's changes apart and undoes a run in all of them", async () => {
  const [user] = await db.insert(schema.users).values({ login: "u" }).returning();
  const [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "a/app", baseBranch: "main", workingBranch: "plenum/x" }).returning();
  const [run] = await db.insert(schema.runs).values({ projectId: project.id }).returning();
  const before = await takeCheckpoint(sandbox, project.id, run.id, [{ dir: "api" }]);
  writeFileSync(at("a.txt"), "app\n");
  writeFileSync(at("_repos/api/a.txt"), "api\n");
  const { checkpoint, files } = await closeCheckpoint(sandbox, project.id, run.id, before);
  await db.update(schema.runs).set({ checkpoint }).where(eq(schema.runs.id, run.id));

  expect(files.map((f) => f.path)).toEqual(["a.txt", "_repos/api/a.txt"]);
  expect((await changedFiles(inRepository(sandbox, { dir: "api" }), project.id)).map((f) => f.path)).toEqual(["a.txt"]);
  await applyUndo(db, sandbox, project, run.id);
  expect([readFileSync(at("a.txt"), "utf8"), readFileSync(at("_repos/api/a.txt"), "utf8")]).toEqual(["one\n", "one\n"]);
});

it("refuses a folder that is not a repository, so Git never falls through to the main one", async () => {
  mkdirSync(at("_repos/gone"), { recursive: true });
  const result = await inRepository(sandbox, { dir: "gone" }).exec("id", ["git", "status"]);
  expect(result.exitCode).not.toBe(0);
});

it("needs a member's own access to every repository", async () => {
  const [owner] = await db.insert(schema.users).values({ login: "owner" }).returning();
  const [member] = await db.insert(schema.users).values({ login: "member" }).returning();
  const [project] = await db.insert(schema.projects)
    .values({ userId: owner.id, repository: "a/app", baseBranch: "main", workingBranch: "work" }).returning();
  const access: Record<string, string[]> = { owner: ["a/app", "a/api"], member: ["a/app"] };
  const deps = {
    app: {
      listRepositories: async (token: string) =>
        access[token].map((fullName, id) => ({ id, fullName, defaultBranch: "main", installationId: 1 })),
    },
  } as unknown as RepositoryDeps;

  await setMember(db, project, member.id, "editor");
  await expect(addRepository(db, project, 1, deps)).rejects.toThrow("member");
  await db.delete(schema.projectMembers);
  await addRepository(db, project, 1, deps);
  expect((await listProjectRepositories(db, project.id)).map((r) => r.dir)).toEqual(["api"]);
  expect(await canReachRepositories(db, project, member.id, deps)).toBe(false);
  await setMember(db, project, member.id, "editor");
  // findProject asks the real forge client, which this member cannot use.
  expect(await findProject(db, project.id, member.id, "viewer")).toBeNull();
  access.member.push("a/api");
  expect(await canReachRepositories(db, project, member.id, deps)).toBe(true);
});
