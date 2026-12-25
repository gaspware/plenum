import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";

import { cleanUp } from "./cleanup";
import { SAVED } from "./disk";
import { runSelfCheck, selfChecks } from "./selfcheck";
import { getMaintenance } from "./state";

const dir = mkdtempSync(path.join(tmpdir(), "maintenance-"));
beforeAll(() => vi.stubEnv("BACKUP_DIR", dir));
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true });
});

it("calls a checkout saved only when nothing in it would be lost", () => {
  const root = mkdtempSync(path.join(tmpdir(), "saved-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });
  const put = (file: string, content = "x") => writeFileSync(path.join(root, file), content);
  const saved = () => {
    try {
      execFileSync("sh", ["-c", SAVED], { cwd: root, stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };
  git("init", "-q");
  put(".gitignore", "dist/\n.env\n");
  git("add", ".");
  git("commit", "-qm", "one");
  expect(saved()).toBe(false); // Not pushed.
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  expect(saved()).toBe(true);
  execFileSync("mkdir", [path.join(root, "dist")]);
  put("dist/out.js");
  expect(saved()).toBe(true);
  put(".env");
  expect(saved()).toBe(false);
  rmSync(path.join(root, ".env"));
  put("new.txt");
  expect(saved()).toBe(false);
  git("stash", "-u", "-q");
  expect(saved()).toBe(false);
  rmSync(root, { recursive: true });
});

const { conversations, projects, runs, users, workspaces } = schema;

async function testDb(): Promise<Db> {
  const db = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(db, { migrationsFolder: "drizzle" });
  return db;
}

async function seed(db: Db) {
  const [owner] = await db.insert(users).values({ login: "o", role: "owner", passwordHash: "h" }).returning();
  const [project] = await db.insert(projects)
    .values({ userId: owner.id, repository: "o/r", baseBranch: "main", workingBranch: "w" }).returning();
  const task = async (ageDays: number) => {
    const [workspace] = await db.insert(workspaces).values({ projectId: project.id, branch: "b", ready: true }).returning();
    await db.insert(conversations).values({ projectId: project.id, title: "t", workspaceId: workspace.id });
    await db.insert(runs).values({ projectId: project.id, workspaceId: workspace.id, createdAt: new Date(Date.now() - ageDays * 86_400_000) });
    return workspace.id;
  };
  return { owner, project, task };
}

it("removes only idle tasks whose work is pushed", async () => {
  const db = await testDb();
  const { project, task } = await seed(db);
  const [old, unsaved, recent] = [await task(10), await task(10), await task(1)];
  const discarded: string[] = [];
  const sandboxes = {
    diskUsage: async () => new Map([[project.id, 4], [old, 3], [unsaved, 2], [recent, 1]]),
    running: async () => [],
    ensure: async () => {},
    stop: async () => {},
    discard: async (id: string) => void discarded.push(id),
    pruneImages: async () => 0,
    exec: async (id: string, command: string[]) => ({
      exitCode: command.at(-1) === SAVED && id === unsaved ? 1 : 0,
      stdout: Buffer.from(""), stderr: Buffer.from(""), truncated: false, timedOut: false,
    }),
  };
  await cleanUp(db, { sandboxes, agents: async () => [], free: async () => 0, maxRunning: 3 });
  expect(discarded).toEqual([old]);
  expect((await getMaintenance()).log.map((e) => e.what)).toEqual(["Removed the files of o/r (t). All of its work was pushed."]);
});

it("alerts the owner when a check after an update fails", async () => {
  const db = await testDb();
  const { owner } = await seed(db);
  const probes = {
    env: { APP_ENCRYPTION_KEY: "k", APP_URL: "https://plenum.example", GITHUB_APP_ID: "1" },
    sandboxes: { checkFirewall: async () => "blocked" as const },
    reach: async () => true,
    preview: async () => false,
    github: async () => { throw new Error("GitHub rejected the app's credentials."); },
  };
  const alert = vi.fn();
  await runSelfCheck(db, "2 abc", (d) => selfChecks(d, probes), alert);
  expect((await getMaintenance()).selfCheck?.checks.map((c) => c.state)).toEqual(["ok", "ok", "warning", "failed"]);
  expect(alert).toHaveBeenCalledWith(db, owner.id, "selfcheck_failed");
});
