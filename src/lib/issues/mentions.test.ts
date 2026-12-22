import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { saveModelKey } from "@/lib/agents/keys";
import type { ModelClient } from "@/lib/agents/client";
import type { IssueClient } from "@/lib/github-app";
import type { GitHubClient } from "@/lib/github";
import { holdProject } from "@/lib/runs/engine";
import { startNext } from "@/lib/runs/queue";
import type { Workspace } from "@/lib/runs/tools";

import { handleMention, mentions, type MentionDeps } from "./mentions";
import { startFromIssue } from "./start";

vi.mock("@/lib/auth/tokens", () => ({ getUserToken: async () => "user-token" }));

let db: Db;
let projectId: string;
let userId: string;

const sandbox = {
  ensure: async () => {},
  stop: async () => {},
  readFile: async () => { throw new Error("missing"); },
} as unknown as Workspace;
const client: ModelClient = async () => ({
  text: "Done.", toolCalls: [], messages: [{ role: "assistant", content: "Done." }],
  usage: { inputTokens: 1, outputTokens: 1 },
});

let writer = true;
const comments: { body: string; replyTo?: number }[] = [];
const app: IssueClient = {
  appSlug: async () => "plenum",
  createIssueToken: async () => "issue-token",
  revokeToken: async () => {},
  canWrite: async () => writer,
  getIssue: async (_, __, number) =>
    ({ number, title: "Broken login", body: "It fails.", isPull: false, comments: [{ author: "bo", body: "Same." }] }),
  createComment: async (_, __, ___, body, replyTo) => void comments.push({ body, replyTo }),
};
const deps = (): MentionDeps => ({ db, app, sandbox, client });

const payload = (body = "@plenum please fix", id = 7, type = "User") => ({
  action: "created",
  repository: { id: 1, full_name: "ada/app" },
  installation: { id: 2 },
  issue: { number: 12 },
  comment: { id: 99, body, user: { id, login: "ada", type } },
});
const stored = () => db.select().from(schema.conversations);

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "test-key-that-is-at-least-32-characters";
  process.env.APP_URL = "https://plenum.test";
  process.env.ALLOWED_GITHUB_LOGINS = "ada";
  const instance = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(instance, { migrationsFolder: "drizzle" });
  db = instance as unknown as Db;
  [{ id: userId }] = await db.insert(schema.users).values({ githubId: 7, login: "ada", role: "owner" }).returning();
  [{ id: projectId }] = await db.insert(schema.projects)
    .values({ userId, repository: "ada/app", baseBranch: "main", workingBranch: "plenum/x" }).returning();
  await saveModelKey(db, userId, "anthropic", "sk-ant-test-key");
});

beforeEach(async () => {
  writer = true;
  comments.length = 0;
  await db.delete(schema.conversations);
});

describe("mentions", () => {
  it("matches the app's name outside quotes and code", () => {
    expect(mentions("hey @Plenum, fix", "plenum")).toBe(true);
    for (const body of ["@plenum-bot", "a@plenum.dev", "> @plenum fix", "`@plenum`", "```\n@plenum\n```"]) {
      expect(mentions(body, "plenum")).toBe(false);
    }
  });

  it("starts a run and acknowledges it with a link", async () => {
    const result = await handleMention("issue_comment", payload(), deps());
    await result!.run!.done;
    const [conversation] = await stored();
    expect(conversation).toMatchObject({ title: "#12 Broken login", pendingMessage: null });
    expect(comments).toEqual([
      { body: `On it: https://plenum.test/projects/${projectId}?conversation=${conversation.id}`, replyTo: undefined },
    ]);
    const events = await db.select().from(schema.runEvents);
    expect(JSON.stringify(events)).toContain("Same.");
  });

  it("starts nothing without write access, a sign-in, or a person", async () => {
    writer = false;
    expect(await handleMention("issue_comment", payload(), deps())).toBeNull();
    writer = true;
    expect(await handleMention("issue_comment", payload("@plenum x", 8), deps())).toBeNull();
    expect(await handleMention("issue_comment", payload("@plenum x", 7, "Bot"), deps())).toBeNull();
    expect(await handleMention("issue_comment", payload("no mention"), deps())).toBeNull();
    expect(await stored()).toEqual([]);
    expect(comments).toEqual([]);
  });

  it("waits while the project is busy", async () => {
    const release = await holdProject(projectId);
    const result = await handleMention("issue_comment", payload(), deps());
    expect(result!.run).toBeNull();
    expect((await stored())[0].pendingMessage).toContain("please fix");
    release();
    const run = await startNext(projectId, deps());
    await run!.done;
    expect(run!.conversationId).toBe(result!.conversationId);
  });
});

describe("startFromIssue", () => {
  it("loads the issue into a new conversation", async () => {
    const started = await startFromIssue(
      { db, sandbox, client, app, github: {} as GitHubClient },
      { id: projectId, userId, repository: "ada/app" }, 12, "implement",
    );
    expect(started.title).toBe("#12 Broken login");
    await vi.waitFor(async () => expect(JSON.stringify(await db.select().from(schema.runEvents))).toContain('"done"'));
  });
});
