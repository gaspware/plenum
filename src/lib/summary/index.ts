/** The morning summary: what was done in the last day, what it cost and what waits. */
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { alertSettings, conversations, modelUsage, projects, runs } from "@/db/schema";
import { deliver, localeOf } from "@/lib/alerts";
import { sendEmail } from "@/lib/alerts/email";
import { sendPush, type Payload } from "@/lib/alerts/push";
import { sendChat } from "@/lib/chat";
import { appUrl } from "@/lib/config";
import { translate } from "@/lib/i18n";
import { listInbox } from "@/lib/inbox";
import { every } from "@/lib/schedule/ticker";
import { nextRun } from "@/lib/schedule/time";

const DAY_MS = 86_400_000;

export type Work = {
  projectId: string; conversationId: string; repository: string; title: string;
  status: "done" | "failed" | "stopped" | "running"; runs: number; costUsd: number;
};

export async function summarize(db: Db, userId: string, now = new Date()) {
  const since = new Date(now.getTime() - DAY_MS);
  const ran = await db.select({
    runId: runs.id, status: runs.status, projectId: projects.id, repository: projects.repository,
    conversationId: conversations.id, title: conversations.title,
  }).from(runs)
    .innerJoin(projects, eq(projects.id, runs.projectId))
    .innerJoin(conversations, eq(conversations.id, runs.conversationId))
    .where(and(eq(projects.userId, userId), gte(runs.createdAt, since), lte(runs.createdAt, now)))
    .orderBy(desc(runs.createdAt));
  const used = await db.select({
    runId: modelUsage.runId,
    costUsd: sql<number>`coalesce(sum(${modelUsage.costUsd}), 0)`.mapWith(Number),
  }).from(modelUsage)
    .where(and(eq(modelUsage.userId, userId), gte(modelUsage.createdAt, since), lte(modelUsage.createdAt, now)))
    .groupBy(modelUsage.runId);
  const costs = new Map(used.map((u) => [u.runId, u.costUsd]));
  // Newest first, so a conversation shows how its latest run ended.
  const work = new Map<string, Work>();
  for (const { runId, ...run } of ran) {
    const entry = work.get(run.conversationId) ?? { ...run, runs: 0, costUsd: 0 };
    entry.runs++;
    entry.costUsd += costs.get(runId) ?? 0;
    work.set(run.conversationId, entry);
  }
  const list = [...work.values()];
  return {
    work: list,
    finished: list.filter((w) => w.status === "done").length,
    failed: list.filter((w) => w.status === "failed").length,
    // All spending, also what no run in the list made, as quick chats.
    costUsd: used.reduce((sum, u) => sum + u.costUsd, 0),
    needs: await listInbox(db, userId),
  };
}

export type Senders = { push: typeof sendPush; email: typeof sendEmail; chat?: typeof sendChat };
const SENDERS: Senders = { push: sendPush, email: sendEmail, chat: sendChat };

/** Counts only, as alerts leave the app. Nothing is sent about a day without news. */
export async function sendSummary(db: Db, userId: string, email: string | null, now = new Date(), send = SENDERS) {
  const { finished, failed, costUsd, needs, work } = await summarize(db, userId, now);
  if (!work.length && !needs.length && !costUsd) return false;
  const locale = await localeOf(db, userId);
  const payload: Payload = {
    title: translate(locale, "Your morning summary"),
    body: translate(locale, "Finished: {finished}. Failed: {failed}. Need you: {needs}. Cost: ${cost}.", {
      finished, failed, needs: needs.length, cost: costUsd.toFixed(2),
    }),
    url: appUrl("/summary").href,
    tag: "summary",
  };
  await Promise.all([deliver(db, userId, email, payload, send, locale), send.chat?.(db, userId, payload)]);
  return true;
}

export const nextSummary = (time: string, timeZone: string, after = new Date()) =>
  nextRun({ days: [0, 1, 2, 3, 4, 5, 6], time, timeZone }, after);

export async function sendDue(db: Db, now = new Date(), send = SENDERS) {
  const due = await db.select().from(alertSettings).where(lte(alertSettings.summaryNextAt, now));
  for (const row of due) {
    if (!row.summaryTime || !row.summaryTimeZone) continue;
    // Moved on first, so a failure or a restart never sends it twice.
    await db.update(alertSettings).set({ summaryNextAt: nextSummary(row.summaryTime, row.summaryTimeZone, now) })
      .where(eq(alertSettings.userId, row.userId));
    await sendSummary(db, row.userId, row.email, now, send)
      .catch((error: Error) => console.error("Could not send a morning summary:", error.message));
  }
}

export const startSummaries = () => every("morning summaries", 60_000, () => sendDue(getDb()));
