import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { ChangesError, type ChangesSandbox } from "@/lib/changes";

import { applyUndo, closeCheckpoint, takeCheckpoint, undoState } from "./checkpoints";

let db: Db;
let dir: string;
let project: { id: string; workingBranch: string };

const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
const commit = () => git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "-am", "c", "--allow-empty");
const write = (file: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
const read = (file: string) => readFileSync(path.join(dir, file), "utf8");
const exists = (file: string) => existsSync(path.join(dir, file));

const sandbox: ChangesSandbox = {
  ensure: async () => {},
  exec: async (_, [command, ...args], options) => {
    const result = spawnSync(command, args, { cwd: dir, input: options?.stdin });
    return { exitCode: result.status!, stdout: result.stdout, stderr: result.stderr, truncated: false, timedOut: false };
  },
};

/** What the engine does around the agents. */
async function agentRun(edit: () => void) {
  const [run] = await db.insert(schema.runs).values({ projectId: project.id }).returning();
  const before = await takeCheckpoint(sandbox, project.id, run.id);
  edit();
  const { checkpoint, files } = await closeCheckpoint(sandbox, project.id, run.id, before);
  await db.update(schema.runs).set({ checkpoint }).where(eq(schema.runs.id, run.id));
  return { id: run.id, files };
}

const apply = (id: string, options?: { redo?: boolean; force?: boolean }) =>
  applyUndo(db, sandbox, project, id, options);

beforeAll(async () => {
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
});

beforeEach(async () => {
  await db.delete(schema.users);
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
  [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "a/b", baseBranch: "main", workingBranch: "plenum/x" }).returning();
  dir = mkdtempSync(path.join(tmpdir(), "checkpoints-"));
  git("init", "--quiet", "-b", project.workingBranch);
  write(".gitignore", "ignored\n");
  write("a.txt", "one\n");
  write("keep.txt", "keep\n");
  write("old.txt", "old\n");
  git("add", "-A");
  commit();
  // Uncommitted work from before the run.
  write("a.txt", "mine\n");
  write("draft.txt", "draft\n");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const edit = () => {
  write("a.txt", "agent\n");
  write("sub/dir/new file.txt", "new\n");
  rmSync(path.join(dir, "old.txt"));
  write("ignored", "secret");
};

describe("undo", () => {
  it("restores only what the run changed, and redo brings it back", async () => {
    const run = await agentRun(edit);
    expect(run.files.map((f) => [f.path, f.status])).toEqual([
      ["a.txt", "modified"], ["old.txt", "deleted"], ["sub/dir/new file.txt", "added"],
    ]);
    write("keep.txt", "edited later\n");

    await apply(run.id);
    expect([read("a.txt"), read("old.txt"), read("draft.txt"), read("keep.txt")])
      .toEqual(["mine\n", "old\n", "draft\n", "edited later\n"]);
    expect(exists("sub")).toBe(false);
    expect(exists("ignored")).toBe(true);
    expect(git("diff", "--cached")).toBe("");
    expect(await undoState(db, sandbox, project)).toMatchObject({ redo: run.id, undone: [run.id] });

    await apply(run.id, { redo: true });
    expect([read("a.txt"), read("sub/dir/new file.txt")]).toEqual(["agent\n", "new\n"]);
    expect(exists("old.txt")).toBe(false);
  });

  it("asks before overwriting later edits, which redo returns", async () => {
    const run = await agentRun(() => write("a.txt", "agent\n"));
    write("a.txt", "later\n");
    expect(await apply(run.id)).toEqual({ edited: ["a.txt"] });
    expect(read("a.txt")).toBe("later\n");
    await apply(run.id, { force: true });
    expect(read("a.txt")).toBe("mine\n");
    await apply(run.id, { redo: true });
    expect(read("a.txt")).toBe("later\n");
  });

  it("undoes runs newest first", async () => {
    const first = await agentRun(() => write("a.txt", "first\n"));
    const second = await agentRun(() => write("a.txt", "second\n"));
    await expect(apply(first.id)).rejects.toThrow(ChangesError);
    await apply(second.id);
    await apply(first.id);
    expect(read("a.txt")).toBe("mine\n");
    expect(await undoState(db, sandbox, project)).toMatchObject({ redo: first.id });
  });

  it("is over once the run's work is committed", async () => {
    const run = await agentRun(() => write("a.txt", "agent\n"));
    git("add", "-A");
    commit();
    expect(await undoState(db, sandbox, project)).toEqual({ undone: [], waiting: [] });
    await expect(apply(run.id)).rejects.toThrow(ChangesError);
  });
});
