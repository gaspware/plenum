import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { execFileSync, spawnSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { DEFAULT_LIMITS, saveLimits } from "@/lib/agents/budget";
import type { ModelClient, ModelResponse } from "@/lib/agents/client";
import { saveModelKey } from "@/lib/agents/keys";
import type { GitHubClient } from "@/lib/github";
import type { CiClient, PublishClient } from "@/lib/github-app";
import type { Workspace } from "@/lib/runs/tools";
import type { GitCommand } from "@/sandbox/clone";

import { repairNext, type RepairDeps } from "./repair";
import { handleWebhook } from "./webhook";

vi.mock("@/lib/auth/tokens", () => ({ getUserToken: async () => "user-token" }));

const SECRET = "hook-secret";
const BRANCH = "plenum/x";
let db: Db;
let projectId: string;
let root: string, work: string, remote: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" }).trim();
const spawn = (command: string, args: string[], input?: string | Buffer) => {
  const result = spawnSync(command, args, { cwd: work, input });
  return { exitCode: result.status!, stdout: result.stdout, stderr: result.stderr, truncated: false, timedOut: false };
};
const sandbox: Workspace = {
  ensure: async () => {},
  stop: async () => {},
  exec: async (_, [command, ...args], options) => spawn(command, args, options?.stdin),
  readFile: async (_, file) => readFileSync(path.join(work, file)),
  writeFile: async (_, file, content) => writeFileSync(path.join(work, file), content),
};

const app: PublishClient & CiClient = {
  listRepositories: async () => [{ id: 1, installationId: 2, fullName: "ada/app", defaultBranch: "main", private: false, pushedAt: null }],
  createCloneToken: async () => "read-token",
  createPushToken: async () => "write-token",
  revokeToken: async () => {},
  findPullRequest: async () => null,
  branchHead: async () => null,
  deleteBranch: async () => {},
  createPullRequest: async () => "",
  failedChecks: async () => [{ name: "test", log: "AssertionError: expected fixed" }],
};

const say = (text: string, ...calls: [string, object][]): ModelResponse => {
  const toolCalls = calls.map(([toolName, input], i) => ({ toolCallId: `${toolName}${i}`, toolName, input }));
  const content = [{ type: "text" as const, text }, ...toolCalls.map((c) => ({ type: "tool-call" as const, ...c }))];
  return { text, toolCalls, messages: [{ role: "assistant", content }], usage: { inputTokens: 1, outputTokens: 1 } };
};

/** A fake provider whose builder writes `content` to a.txt. */
function fixer(content: string) {
  const steps = [
    say("", ["delegate", { agent: "builder", task: "fix it" }]),
    say("", ["write", { path: "a.txt", content }]),
    say("Fixed."),
    say("Done."),
  ];
  const prompts: string[] = [];
  const client: ModelClient = async (_target, _key, request) => {
    prompts.push(JSON.stringify(request.messages));
    return steps.shift()!;
  };
  return { client, prompts };
}

const deps = (client: ModelClient): RepairDeps => ({
  db,
  app,
  sandbox,
  client,
  github: { getUser: async () => ({ id: 1, login: "ada", name: "Ada", email: null }) } as unknown as GitHubClient,
  git: async ({ script, args: [, ...args], token }: GitCommand) =>
    spawn("sh", ["-c", script, "git", remote, ...args], `${token}\n`),
});

function deliver(event: string, payload: object, delivery: string = randomUUID(), secret = SECRET) {
  const body = JSON.stringify({ repository: { full_name: "ada/app" }, ...payload });
  const repair = vi.fn();
  const request = new Request("http://x/api/github/webhook", {
    method: "POST",
    body,
    headers: {
      "x-github-event": event,
      "x-github-delivery": delivery,
      "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
    },
  });
  return handleWebhook(db, SECRET, request, repair).then((response) => ({ status: response.status, repair }));
}

const checkRun = (sha: string, conclusion = "failure", branch = BRANCH) => ({
  action: "completed",
  check_run: { name: "test", head_sha: sha, conclusion, check_suite: { head_branch: branch } },
});
const failures = () => db.select().from(schema.ciFailures);
const head = () => git(work, "rev-parse", "HEAD");
/** A commit Plenum pushed. */
const agentCommit = async (attempt = 0) => {
  await db.insert(schema.agentCommits).values({ projectId, sha: head(), branch: BRANCH, attempt });
  return head();
};

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  for (const name of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY"]) delete process.env[name];
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance;
});

beforeEach(async () => {
  await db.delete(schema.users);
  const [user] = await db.insert(schema.users).values({ githubId: 1, login: "ada", role: "owner" }).returning();
  const [project] = await db.insert(schema.projects)
    .values({ userId: user.id, repository: "ada/app", baseBranch: "main", workingBranch: BRANCH }).returning();
  projectId = project.id;
  await saveModelKey(db, user.id, "anthropic", "anthropic-key");

  root = mkdtempSync(path.join(tmpdir(), "repair-"));
  [remote, work] = [path.join(root, "remote"), path.join(root, "work")];
  git(root, "init", "--quiet", "--bare", "-b", "main", remote);
  git(root, "init", "--quiet", "-b", BRANCH, work);
  writeFileSync(path.join(work, "a.txt"), "broken\n");
  git(work, "add", "-A");
  git(work, "commit", "--quiet", "-m", "one");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("webhooks", () => {
  it("refuses a bad signature", async () => {
    expect((await deliver("check_run", checkRun(head()), "d", "wrong")).status).toBe(401);
    expect(await db.select().from(schema.webhookDeliveries)).toHaveLength(0);
  });

  it("starts one repair for one failure, however often and however it is reported", async () => {
    const sha = await agentCommit();
    const first = await deliver("check_run", checkRun(sha), "same");
    expect(first.repair).toHaveBeenCalledWith(projectId);
    const repeated = await deliver("check_run", checkRun(sha), "same");
    const suite = await deliver("check_suite", {
      action: "completed", check_suite: { head_sha: sha, head_branch: BRANCH, conclusion: "failure" },
    });
    const status = await deliver("status", { sha, state: "error", context: "ci", branches: [{ name: BRANCH }] });
    for (const later of [repeated, suite, status]) expect(later.repair).not.toHaveBeenCalled();
    expect(await failures()).toMatchObject([{ sha, check: "test", status: "pending" }]);
  });

  it("only shows failures on commits Plenum did not push, and ignores other branches", async () => {
    expect((await deliver("check_run", checkRun(head()))).repair).not.toHaveBeenCalled();
    await deliver("check_run", checkRun("f".repeat(40), "failure", "main"));
    expect(await failures()).toMatchObject([{ sha: head(), status: "external" }]);
  });
});

describe("repair", () => {
  it("fixes, commits and pushes, then closes on a passing check", async () => {
    const sha = await agentCommit();
    await deliver("check_run", checkRun(sha));
    const { client, prompts } = fixer("fixed\n");
    await (await repairNext(projectId, deps(client)))!.done;

    expect(prompts[0]).toContain("expected fixed");
    expect(git(remote, "show", `${BRANCH}:a.txt`)).toBe("fixed");
    expect(await failures()).toMatchObject([{ status: "pushed", repairSha: head() }]);
    const [repaired] = await db.select().from(schema.agentCommits).where(eq(schema.agentCommits.sha, head()));
    expect(repaired.attempt).toBe(1);

    await deliver("check_run", checkRun(head(), "success"));
    expect(await failures()).toMatchObject([{ status: "passed" }]);
  });

  it("stops at the attempt limit", async () => {
    await saveLimits(db, projectId, { ...DEFAULT_LIMITS, ciRepairAttempts: 2 });
    await deliver("check_run", checkRun(await agentCommit(2)));
    expect(await repairNext(projectId, deps(fixer("x").client))).toBeNull();
    expect(await failures()).toMatchObject([{ status: "limit" }]);
  });

  it("leaves the user's uncommitted work alone", async () => {
    await deliver("check_run", checkRun(await agentCommit()));
    writeFileSync(path.join(work, "mine.txt"), "mine\n");
    expect(await repairNext(projectId, deps(fixer("x").client))).toBeNull();
    expect(await failures()).toMatchObject([{ status: "skipped" }]);
  });

  it("does not run when automatic repair is off", async () => {
    await db.update(schema.projects).set({ autoRepair: false });
    expect((await deliver("check_run", checkRun(await agentCommit()))).repair).not.toHaveBeenCalled();
    expect(await failures()).toMatchObject([{ status: "off" }]);
  });
});
