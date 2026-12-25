import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import type { ModelClient } from "@/lib/agents/client";
import { saveModelKey } from "@/lib/agents/keys";
import type { GitHubClient } from "@/lib/github";
import { RunActiveError, startRun, stopRun, type RunDeps } from "@/lib/runs/engine";
import { listQueued } from "@/lib/runs/followups";
import { enqueue, startNext } from "@/lib/runs/queue";
import type { Workspace } from "@/lib/runs/tools";
import { idle, SandboxLimitError, toStop, markBusy } from "@/sandbox/limit";

import { pinProject, projectStatuses } from "@/lib/projects/status";
import { rewind } from "@/lib/runs/rewind";
import { searchConversations } from "@/lib/runs/conversations";

import { deleteTask, listTasks, renameTask } from "./index";

vi.mock("@/lib/auth/tokens", () => ({ getUserToken: async () => "user-token" }));

let db: Db;
let project: typeof schema.projects.$inferSelect;
const ensured: string[] = [];
const cloned: { projectId: string; baseBranch: string; workingBranch: string }[] = [];

const sandbox = {
  ensure: async (id: string) => void ensured.push(id),
  readFile: async () => { throw new Error("missing"); },
  exec: async () => ({ exitCode: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), truncated: false, timedOut: false }),
} as unknown as Workspace;

const cloneDeps: RunDeps["cloneDeps"] = {
  github: {} as GitHubClient,
  app: {
    listRepositories: async () => [{ id: 1, installationId: 2, fullName: "a/b", defaultBranch: "main" }],
    createCloneToken: async () => "clone-token",
    revokeToken: async () => {},
  } as unknown as NonNullable<RunDeps["cloneDeps"]>["app"],
  clone: async (request) => void cloned.push(request),
};

/** Never answers until the run is stopped. */
const hang: ModelClient = (_target, _key, { abortSignal }) => new Promise((_, reject) => {
  abortSignal!.addEventListener("abort", () => reject(abortSignal!.reason));
});

const deps = { sandbox, cloneDeps, client: hang };
const start = (message: string, conversationId?: string) =>
  startRun({ db, ...deps }, { projectId: project.id, userId: project.userId, message, conversationId });
const send = (message: string) => enqueue({ db, ...deps }, project.id, { message, mode: "implement", kind: "next", images: [], imageIds: [] });
const running = async () => (await listTasks(db, project)).filter((t) => t.state === "running");

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  process.env.SANDBOX_MAX_RUNNING = "2";
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance as unknown as Db;
});

beforeEach(async () => {
  await db.delete(schema.users);
  ensured.length = 0;
  cloned.length = 0;
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada" }).returning();
  [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "a/b", baseBranch: "main", workingBranch: "plenum/x" }).returning();
  await saveModelKey(db, user.id, "anthropic", "anthropic-key");
});

describe("parallel tasks", () => {
  it("gives the first task the project's checkout and later ones their own, up to the limit", async () => {
    const first = await start("one");
    const second = await start("two");
    await vi.waitFor(() => expect(ensured).toHaveLength(2));
    const [tasks] = [await listTasks(db, project)];
    expect(tasks.map((t) => [t.title, t.shared, t.state])).toEqual([["two", false, "running"], ["one", true, "running"]]);
    const own = tasks[0].branch;
    expect(own).toMatch(/^plenum\/[0-9a-f]{8}$/);
    expect(cloned).toMatchObject([{ baseBranch: "main", workingBranch: own }]);
    expect(ensured).toContain(project.id);
    expect(ensured).toContain(cloned[0].projectId);

    await expect(start("three")).rejects.toThrow(RunActiveError);
    const third = await send("three");
    expect(await listQueued(db, third)).toHaveLength(1);
    expect((await listTasks(db, project))[0].state).toBe("waiting");

    stopRun(project.id);
    await first.done;
    const next = (await startNext(project.id, { db, ...deps }))!;
    expect(next.conversationId).toBe(third);
    expect((await running()).map((t) => t.title).sort()).toEqual(["three", "two"]);

    // Stopped only once both have a checkout, or a stop could miss the one still starting.
    await vi.waitFor(() => expect(cloned).toHaveLength(2));
    const other = cloned.map((c) => c.projectId);
    for (const workspace of other) stopRun(workspace);
    await Promise.all([second.done, next.done]);
  });

  it("deletes a task with its own checkout, but not while it runs", async () => {
    await db.insert(schema.conversations).values({ projectId: project.id, title: "first" });
    const run = await start("two");
    const removed: string[] = [];
    const sandboxes = { remove: async (id: string) => void removed.push(id) };
    await expect(deleteTask(db, project.id, run.conversationId, sandboxes)).rejects.toThrow("Stop the task");
    await vi.waitFor(() => expect(cloned).toHaveLength(1));
    stopRun(cloned[0].projectId);
    await run.done;
    expect(await deleteTask(db, project.id, run.conversationId, sandboxes)).toBe(true);
    expect(removed).toEqual([cloned[0].projectId]);
    expect(await db.select().from(schema.workspaces)).toEqual([]);
    expect((await listTasks(db, project)).map((t) => t.title)).toEqual(["first"]);
  });
});

describe("sandbox limit", () => {
  it("stops the least recently used free sandbox, never a busy one", () => {
    const doneA = markBusy("a");
    const doneB = markBusy("b");
    expect(() => toStop(["a", "b"], 2)).toThrow(SandboxLimitError);
    doneA();
    expect(toStop(["a", "b"], 2)).toEqual(["a"]);
    expect(toStop(["a", "b"], 3)).toEqual([]);
    expect(idle(["a", "b"], 1000, Date.now() + 2000)).toEqual(["a"]);
    doneB();
  });
});

describe("finding a chat", () => {
  it("renames a task and searches names and messages, taking % and _ literally", async () => {
    const [conversation] = await db.insert(schema.conversations).values({ projectId: project.id, title: "Old" }).returning();
    await db.insert(schema.runEvents).values({ conversationId: conversation.id, type: "user", payload: { text: "Fix the 100% CPU loop" } });
    expect(await renameTask(db, project.id, conversation.id, "Busy loop")).toBe(true);
    expect(await renameTask(db, crypto.randomUUID(), conversation.id, "Not mine")).toBe(false);
    expect(await searchConversations(db, project.id, "busy")).toEqual([{ id: conversation.id, projectId: project.id, title: "Busy loop", snippet: "" }]);
    expect((await searchConversations(db, project.id, "100% cpu"))[0].snippet).toContain("100% CPU");
    expect(await searchConversations(db, project.id, "1_0")).toEqual([]);
    expect(await searchConversations(db, crypto.randomUUID(), "cpu")).toEqual([]);
  });
});

describe("the home page", () => {
  it("says which project needs you, until a later run or message answers", async () => {
    const [conversation] = await db.insert(schema.conversations).values({ projectId: project.id, title: "t" }).returning();
    const run = (status: "done" | "failed", minute: number) => db.insert(schema.runs)
      .values({ projectId: project.id, conversationId: conversation.id, status, createdAt: new Date(2030, 0, 1, 0, minute) });
    const event = (type: string) => db.insert(schema.runEvents).values({ conversationId: conversation.id, type, payload: {} });
    const status = async () => (await projectStatuses(db, project.userId)).get(project.id);
    await run("failed", 1);
    expect(await status()).toEqual({ running: false, needs: "failed" });
    await run("done", 2);
    await event("user");
    await event("plan");
    expect(await status()).toEqual({ running: false, needs: "plan" });
    await event("user");
    expect((await status())?.needs).toBeUndefined();
    await pinProject(db, crypto.randomUUID(), project.id, true);
    const [row] = await db.select().from(schema.projects);
    expect(row.pinned).toBe(false);
  });
});

describe("taking back a message", () => {
  it("removes the last message and what followed, but not steering or earlier turns", async () => {
    const [conversation] = await db.insert(schema.conversations).values({ projectId: project.id, title: "t" }).returning();
    const add = async (type: string, payload: object) =>
      (await db.insert(schema.runEvents).values({ conversationId: conversation.id, type, payload }).returning())[0];
    await add("user", { text: "first" });
    await add("text", { text: "reply" });
    const second = await add("user", { text: "second", mode: "plan" });
    await add("user", { text: "and this", steered: true });
    await add("text", { text: "reply two" });
    const result = await rewind(db, sandbox, project, conversation.id);
    expect(result).toEqual({ text: "second", mode: "plan", imageIds: [], from: second.id });
    expect(await db.select().from(schema.runEvents)).toHaveLength(2);
  });
});
