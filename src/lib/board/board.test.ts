import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import type { ModelClient, ModelResponse } from "@/lib/agents/client";
import { saveModelKey } from "@/lib/agents/keys";
import { dismiss, listInbox } from "@/lib/inbox";
import { createChat, findChat, moveChat, sendMessage } from "@/lib/quick-chat";

import { addTask, getBoard, moveTask, setBoard } from "./index";
import { recoverBoard, startQueuedTasks, type BoardDeps } from "./runner";

let db: Db;
let userId: string;
let projectId: string;

beforeAll(async () => {
  process.env.APP_ENCRYPTION_KEY = "0".repeat(64);
  const local = drizzle(new PGlite(), { schema, casing: "snake_case" });
  await migrate(local, { migrationsFolder: "drizzle" });
  db = local as unknown as Db;
});

beforeEach(async () => {
  await db.delete(schema.users);
  [{ id: userId }] = await db.insert(schema.users).values({ login: "ada", role: "owner" }).returning();
  [{ id: projectId }] = await db.insert(schema.projects)
    .values({ userId, repository: "ada/app", baseBranch: "main", workingBranch: "work" }).returning();
  await saveModelKey(db, userId, "anthropic", "sk-test");
});

const add = (prompt: string) => addTask(db, userId, { projectId, prompt, openPullRequest: false });
const queued = async () => (await getBoard(db, userId)).queued.map((t) => t.prompt);

describe("task board", () => {
  it("keeps the order the user sets", async () => {
    await add("one");
    await add("two");
    await add("three");
    const [, , third] = (await getBoard(db, userId)).queued;
    await moveTask(db, userId, third.id, true);
    expect(await queued()).toEqual(["one", "three", "two"]);
  });

  it("waits until the queue is on and its time has come", async () => {
    await add("one");
    const deps = { db } as BoardDeps;
    expect(await startQueuedTasks(deps)).toEqual([]);
    await setBoard(db, userId, true, new Date(Date.now() + 3_600_000));
    expect(await startQueuedTasks(deps)).toEqual([]);
    expect(await queued()).toEqual(["one"]);
  });

  it("pauses at the monthly cap and reports an interrupted task", async () => {
    await add("one");
    await add("two");
    await db.insert(schema.accountLimits).values({ userId, monthlyTokens: 0 });
    await setBoard(db, userId, true);
    await startQueuedTasks({ db } as BoardDeps);
    expect(await getBoard(db, userId)).toMatchObject({ running: false, reason: "The monthly cap was reached." });
    await db.update(schema.boardTasks).set({ status: "running" }).where(eq(schema.boardTasks.prompt, "one"));
    await recoverBoard({ db } as BoardDeps);
    const inbox = await listInbox(db, userId);
    expect(inbox.map((i) => i.title).sort()).toEqual(["Queued task failed", "Task queue paused"]);
    await dismiss(db, userId, inbox.map((i) => i.key));
    expect(await listInbox(db, userId)).toEqual([]);
  });
});

describe("quick chat", () => {
  const client: ModelClient = async () =>
    ({ text: "An answer.", toolCalls: [], messages: [], usage: { inputTokens: 5, outputTokens: 2 } }) as unknown as ModelResponse;

  it("answers without a project, counts the usage and moves into one", async () => {
    const chat = await createChat(db, userId, "anthropic", "claude-sonnet-5-6");
    await sendMessage(db, chat, "How should I plan a game?", { client });
    expect((await findChat(db, userId, chat.id))!.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    const [usage] = await db.select().from(schema.modelUsage).where(eq(schema.modelUsage.userId, userId));
    expect(usage).toMatchObject({ repository: "Quick chat", inputTokens: 5 });
    const conversationId = await moveChat(db, userId, chat.id, projectId);
    const events = await db.select().from(schema.runEvents).where(eq(schema.runEvents.conversationId, conversationId));
    expect(events.map((e) => e.type)).toEqual(["user", "text", "history"]);
  });
});
