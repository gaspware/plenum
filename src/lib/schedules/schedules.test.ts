import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import { addTask, getBoard, setBoard } from "@/lib/board";
import { startQueuedTasks } from "@/lib/board/runner";
import * as schema from "@/db/schema";
import type { ModelClient, ModelResponse } from "@/lib/agents/client";
import { saveModelKey } from "@/lib/agents/keys";
import type { GitHubClient } from "@/lib/github";
import type { PublishClient } from "@/lib/github-app";
import { describe as cadence, nextRun } from "@/lib/schedule/time";
import type { GitCommand } from "@/sandbox/clone";

import { listSchedules, runNow, saveSchedule, setEnabled } from "./index";
import { claimDue, recoverSchedules, startPending, type ScheduleDeps } from "./runner";
import { parseSchedule, type ScheduleInput } from "./rules";

vi.mock("@/lib/auth/tokens", () => ({ getUserToken: async () => "user-token" }));

const at = (iso: string) => new Date(iso);

describe("recurrence", () => {
  const nightly = { days: [0, 1, 2, 3, 4, 5, 6], time: "02:30", timeZone: "Europe/Oslo" };
  it("follows the wall clock across daylight saving", () => {
    // The clocks skip 02:00–03:00 on 28 March 2027 and repeat it on 31 October 2027.
    expect(nextRun(nightly, at("2027-03-27T12:00:00Z"))).toEqual(at("2027-03-28T01:30:00Z"));
    expect(nextRun(nightly, at("2027-03-28T01:30:00Z"))).toEqual(at("2027-03-29T00:30:00Z"));
    expect(nextRun(nightly, at("2027-10-30T12:00:00Z"))).toEqual(at("2027-10-31T00:30:00Z"));
    expect(nextRun(nightly, at("2027-10-31T00:30:00Z"))).toEqual(at("2027-11-01T01:30:00Z"));
  });
  it("keeps to the chosen days", () => {
    // 22 December 2026 is a Tuesday.
    expect(nextRun({ days: [1], time: "09:00", timeZone: "UTC" }, at("2026-12-22T00:00:00Z")))
      .toEqual(at("2026-12-28T09:00:00Z"));
    expect(cadence({ days: [1, 2, 3, 4, 5], time: "09:00" })).toBe("Weekdays at 09:00");
    expect(cadence({ days: [0, 5], time: "09:00" })).toBe("Fridays and Sundays at 09:00");
  });
  it("refuses input that could not be scheduled", () => {
    const good = { name: "n", prompt: "p", days: [1], time: "09:00", timeZone: "UTC", maxTokens: 5000 };
    expect(parseSchedule(good)).toMatchObject({ openPullRequest: false, maxUsd: null });
    for (const bad of [{ days: [] }, { time: "25:00" }, { timeZone: "Mars" }, { maxTokens: 0 }, { maxUsd: -1 }]) {
      expect(parseSchedule({ ...good, ...bad })).toBeTypeOf("string");
    }
  });
});

let db: Db;
let project: typeof schema.projects.$inferSelect;
let root: string, work: string, remote: string;
const discarded: string[] = [];
const pulls: { head: string; base: string; title: string }[] = [];

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
const spawn = (command: string, args: string[], input?: string | Buffer) => {
  const result = spawnSync(command, args, { cwd: work, input });
  return { exitCode: result.status!, stdout: result.stdout, stderr: result.stderr, truncated: false, timedOut: false };
};

const sandbox: ScheduleDeps["sandbox"] = {
  ensure: async () => {},
  stop: async () => {},
  discard: async (id) => void discarded.push(id),
  exec: async (_, [command, ...args], options) => spawn(command, args, options?.stdin),
  readFile: async (_, file) => readFileSync(path.join(work, file)),
  writeFile: async (_, file, content) => writeFileSync(path.join(work, file), content),
};

const app: PublishClient = {
  listRepositories: async () => [{ id: 1, installationId: 2, fullName: "ada/app", defaultBranch: "main", private: false, pushedAt: null }],
  createCloneToken: async () => "read-token",
  createPushToken: async () => "write-token",
  revokeToken: async () => {},
  findPullRequest: async () => null,
  branchHead: async () => null,
  deleteBranch: async () => {},
  createPullRequest: async (_, __, pull) => {
    pulls.push(pull);
    return "https://github.com/ada/app/pull/7";
  },
};

const say = (text: string, ...calls: [string, object][]): ModelResponse => {
  const toolCalls = calls.map(([toolName, input], i) => ({ toolCallId: `${toolName}${i}`, toolName, input }));
  const content = [{ type: "text" as const, text }, ...toolCalls.map((c) => ({ type: "tool-call" as const, ...c }))];
  return { text, toolCalls, messages: [{ role: "assistant", content }], usage: { inputTokens: 1, outputTokens: 1 } };
};
/** The builder writes a file. */
function writer(): ModelClient {
  const steps = [
    say("", ["delegate", { agent: "builder", task: "do it" }]),
    say("", ["write", { path: "b.txt", content: "new\n" }]),
    say("Wrote."),
    say("Done."),
  ];
  return async () => steps.shift()!;
}
const idle: ModelClient = async () => say("Nothing to do.");

const deps = (client: ModelClient): ScheduleDeps => ({
  db, sandbox, client, app,
  github: { getUser: async () => ({ id: 1, login: "ada", name: "Ada", email: null }) } as unknown as GitHubClient,
  git: async ({ script, args: [, ...args], token }: GitCommand) => spawn("sh", ["-c", script, "git", remote, ...args], `${token}\n`),
  cloneDeps: {
    github: {} as GitHubClient,
    app: app as unknown as NonNullable<ScheduleDeps["cloneDeps"]>["app"],
    clone: async ({ baseBranch, workingBranch }) => {
      rmSync(work, { recursive: true, force: true });
      git(root, "clone", "--quiet", "--branch", baseBranch, remote, work);
      git(work, "switch", "--quiet", "-c", workingBranch);
    },
  },
});

const input: ScheduleInput = {
  name: "Nightly", prompt: "Update things", days: [0, 1, 2, 3, 4, 5, 6], time: "03:00", timeZone: "UTC",
  openPullRequest: false, testsOnly: false, maxTokens: 100_000, maxUsd: null,
};

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance as unknown as Db;
});

beforeEach(async () => {
  await db.delete(schema.users);
  discarded.length = 0;
  pulls.length = 0;
  root = mkdtempSync(path.join(tmpdir(), "schedule-"));
  [remote, work] = ["remote", "work"].map((name) => path.join(root, name));
  git(root, "init", "--quiet", "--bare", "-b", "main", remote);
  git(root, "clone", "--quiet", remote, work);
  writeFileSync(path.join(work, "a.txt"), "one\n");
  git(work, "switch", "--quiet", "-c", "main");
  git(work, "add", "-A");
  git(work, "commit", "--quiet", "-m", "one");
  git(work, "push", "--quiet", "origin", "main");
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada", role: "owner" }).returning();
  [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "ada/app", baseBranch: "main", workingBranch: "plenum/x" }).returning();
  await saveModelKey(db, user.id, "anthropic", "anthropic-key");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const only = async () => (await listSchedules(db, project.id))[0];
const go = async (client: ModelClient) => {
  await runNow(db, project, (await only()).id);
  await Promise.all(await startPending(deps(client)));
  return (await only()).runs[0];
};
const branches = () => git(remote, "branch", "--format=%(refname:short)").split("\n");

describe("scheduled runs", () => {
  it("claims a due time once, counts missed times as one and does not pile up", async () => {
    await saveSchedule(db, project, input, undefined, at("2026-12-01T00:00:00Z"));
    const now = at("2026-12-10T12:00:00Z");
    await Promise.all([claimDue(db, now), claimDue(db, now)]);
    expect((await only()).runs.map((r) => r.status)).toEqual(["pending"]);
    expect((await only()).nextRunAt).toBe("2026-12-11T03:00:00.000Z");
    await claimDue(db, at("2026-12-11T03:00:00Z"));
    expect((await only()).runs.map((r) => r.status).sort()).toEqual(["pending", "skipped"]);
    await expect(runNow(db, project, (await only()).id)).rejects.toThrow("has not finished");
  });

  it("does not start again what a restart cut off, or run while paused", async () => {
    await saveSchedule(db, project, input);
    const { id } = await only();
    await runNow(db, project, id);
    await db.update(schema.scheduleRuns).set({ status: "running" });
    await recoverSchedules(db);
    expect(await startPending(deps(idle))).toEqual([]);
    expect((await only()).runs[0]).toMatchObject({ status: "failed", reason: "The app restarted during the run." });
    await runNow(db, project, id);
    await setEnabled(db, project, id, false);
    await claimDue(db, at("2030-01-01T00:00:00Z"));
    expect((await only()).runs.map((r) => r.status)).toEqual(["skipped", "failed"]);
  });

  it("opens a pull request from its own branch when allowed, and frees the sandbox", async () => {
    await saveSchedule(db, project, { ...input, openPullRequest: true });
    const main = git(remote, "rev-parse", "main");
    expect(await go(writer())).toMatchObject({ status: "opened", pullRequest: "https://github.com/ada/app/pull/7" });
    const [branch] = branches().filter((b) => b !== "main");
    expect(pulls).toMatchObject([{ head: branch, base: "main", title: "Nightly" }]);
    expect(git(remote, "rev-parse", "main")).toBe(main);
    const [workspace] = await db.select().from(schema.workspaces);
    expect(workspace).toMatchObject({ ready: false, startFrom: branch });
    expect(discarded).toEqual([workspace.id]);
    const audit = await db.select().from(schema.auditEvents).orderBy(schema.auditEvents.id);
    expect(audit.map((a) => a.type)).toEqual(["schedule", "schedule", "run", "commit", "push", "pull_request"]);
  });

  it("skips a run while the last pull request is still open", async () => {
    await saveSchedule(db, project, { ...input, openPullRequest: true });
    await go(writer());
    const find = vi.spyOn(app, "findPullRequest").mockResolvedValue({
      url: "https://github.com/ada/app/pull/7", number: 7, state: "open", draft: false, sha: "s",
    });
    expect(await go(writer())).toMatchObject({ status: "skipped", reason: expect.stringContaining("/pull/7") });
    expect(find).toHaveBeenCalledWith("user-token", "ada/app", pulls[0].head);
    expect(pulls).toHaveLength(1);
    find.mockResolvedValue(null);
    expect(await go(writer())).toMatchObject({ status: "opened" });
    find.mockRestore();
  });

  it("leaves changes for review without permission", async () => {
    await saveSchedule(db, project, input);
    expect(await go(writer())).toMatchObject({ status: "changes", pullRequest: null });
    expect(branches()).toEqual(["main"]);
    expect(discarded).toEqual([]);
    expect(pulls).toEqual([]);
  });

  const then = (first: ModelClient, rest: ModelClient): ModelClient => {
    let calls = 0;
    return (...args) => (calls++ < 4 ? first(...args) : rest(...args));
  };

  it("marks a task not done after two more tries", async () => {
    await db.update(schema.projects).set({ doneRules: { files: ["CHANGELOG.md"] } });
    await saveSchedule(db, project, { ...input, openPullRequest: true });
    expect(await go(then(writer(), idle))).toMatchObject({ status: "failed" });
    const notices = (await db.select().from(schema.runEvents).orderBy(schema.runEvents.id))
      .filter((e) => e.type === "notice").map((e) => (e.payload as { text: string }).text);
    expect(notices.map((text) => text.split(/[:.]/)[0])).toEqual([
      "Not done yet, trying again (1 of 2)", "Not done yet, trying again (2 of 2)", "Not done",
    ]);
    expect(pulls).toEqual([]);
  });

  it("opens no pull request when a test-writing run changed other files", async () => {
    await saveSchedule(db, project, { ...input, openPullRequest: true, testsOnly: true });
    expect(await go(writer())).toMatchObject({ status: "failed" });
    expect(pulls).toEqual([]);
    expect(branches()).toEqual(["main"]);
  });

  it("frees the sandbox of a run with nothing to do", async () => {
    await saveSchedule(db, project, { ...input, openPullRequest: true });
    expect(await go(idle)).toMatchObject({ status: "unchanged" });
    expect(discarded).toHaveLength(1);
    expect(pulls).toEqual([]);
  });

  it("stops at the schedule's own limit", async () => {
    await saveSchedule(db, project, { ...input, maxTokens: 1_000 });
    await db.update(schema.schedules).set({ maxTokens: 1 });
    expect(await go(writer())).toMatchObject({ status: "failed" });
    const events = await db.select().from(schema.runEvents).where(eq(schema.runEvents.type, "notice"));
    expect(JSON.stringify(events)).toContain("schedule token budget");
  });
});

describe("task board", () => {
  it("runs a queued task, opens its pull request and turns the queue off", async () => {
    await addTask(db, project.userId, { projectId: project.id, prompt: "Add b.txt", openPullRequest: true });
    await setBoard(db, project.userId, true);
    await Promise.all(await startQueuedTasks(deps(writer())));
    const [task] = (await getBoard(db, project.userId)).started;
    expect(task).toMatchObject({ status: "opened", pullRequest: "https://github.com/ada/app/pull/7" });
    expect(pulls).toMatchObject([{ base: "main", title: "Add b.txt" }]);
    expect(discarded).toHaveLength(1);
    await startQueuedTasks(deps(idle));
    expect((await getBoard(db, project.userId)).running).toBe(false);
  });
});
