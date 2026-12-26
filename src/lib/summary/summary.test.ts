import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import * as schema from "@/db/schema";
import { saveAlertSettings, sendAlert, subscribeDevice } from "@/lib/alerts";
import { answer } from "@/lib/chat/reply";

import { nextSummary, sendDue, summarize } from ".";

const db = drizzle(new PGlite(), { schema, casing: "snake_case" });
let userId: string, projectId: string, conversationId: string, planId: string;

beforeAll(async () => {
  vi.stubEnv("APP_ENCRYPTION_KEY", "k".repeat(32));
  vi.stubEnv("APP_URL", "https://plenum.example.com");
  vi.stubEnv("ALLOWED_GITHUB_USERS", "ada");
  await migrate(db, { migrationsFolder: "drizzle" });
  userId = (await db.insert(schema.users).values({ githubId: 1, login: "ada", role: "owner" }).returning())[0].id;
  projectId = (await db.insert(schema.projects)
    .values({ userId, repository: "ada/app", baseBranch: "main", workingBranch: "plenum/x" }).returning())[0].id;
  conversationId = (await db.insert(schema.conversations).values({ projectId, title: "Add login" }).returning())[0].id;
  const [run] = await db.insert(schema.runs).values({ projectId, conversationId }).returning();
  await db.insert(schema.modelUsage).values({
    userId, projectId, repository: "ada/app", runId: run.id, slot: "orchestrator", provider: "p", model: "m",
    inputTokens: 1, outputTokens: 1, costUsd: 0.5,
  });
  planId = (await db.insert(schema.plans).values({ projectId, conversationId, title: "Plan", content: "- step" }).returning())[0].id;
  await subscribeDevice(db, userId, { endpoint: "https://push.example.com/a", p256dh: "p", auth: "a" }, "Chrome");
});
afterAll(() => vi.unstubAllEnvs());

const senders = () => ({ push: vi.fn(async () => "sent" as const), email: vi.fn(async () => true) });

describe("morning summary", () => {
  it("lists the last day's work and its cost", async () => {
    const summary = await summarize(db, userId, new Date(Date.now() + 1000));
    expect(summary).toMatchObject({ finished: 1, failed: 0, costUsd: 0.5 });
    expect(summary.work).toMatchObject([{ title: "Add login", runs: 1, costUsd: 0.5 }]);
  });

  it("is sent once when due, with counts only", async () => {
    const now = new Date(Date.now() + 1000);
    await saveAlertSettings(db, userId, {
      finished: true, failed: true, needsYou: true, summaryTime: "07:00", summaryTimeZone: "Europe/Oslo", summaryNextAt: now,
    });
    const send = senders();
    await sendDue(db, now, send);
    await sendDue(db, now, send);
    expect(send.push).toHaveBeenCalledOnce();
    expect(send.push).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      body: expect.stringContaining("Cost: $0.50"), url: "https://plenum.example.com/summary",
    }));
    const [row] = await db.select().from(schema.alertSettings).where(eq(schema.alertSettings.userId, userId));
    expect(row.summaryNextAt).toEqual(nextSummary("07:00", "Europe/Oslo", now));
  });
});

describe("answers from a notification", () => {
  it("offers to approve or reply to a plan", async () => {
    const send = senders();
    await sendAlert(db, { projectId, conversationId, alert: "plan" }, send);
    expect(send.push).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      actions: [expect.objectContaining({ action: "approve" }), expect.objectContaining({ action: "reply", type: "text" })],
      reply: { conversationId, planId },
    }));
  });

  it("approves only the plan it was about, and revises on any other text", async () => {
    const run = { startRun: vi.fn(async () => ({}) as never), enqueue: vi.fn(async () => conversationId) };
    const from = { userId, kind: "notification" };
    expect(await answer(db, from, conversationId, "approve", run, "00000000-0000-4000-8000-000000000001"))
      .toContain("changed");
    expect(run.startRun).not.toHaveBeenCalled();
    await answer(db, from, conversationId, "also add tests", run, planId);
    expect(run.enqueue).toHaveBeenCalledWith(expect.anything(), projectId, expect.objectContaining({ mode: "plan" }));
    await answer(db, from, conversationId, "approve", run, planId);
    expect(run.startRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ planId, mode: "implement" }));
  });
});
