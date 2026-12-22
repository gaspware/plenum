/** What each of a user's projects is doing, for the home page. */
import { and, desc, eq, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { projects, queuedMessages, runEvents, runs } from "@/db/schema";

export type ProjectStatus = { running: boolean; needs?: "message" | "plan" | "failed" };

export const NEEDS = {
  message: "a message is waiting for you",
  plan: "a plan is waiting for approval",
  failed: "the last run failed",
};

export async function projectStatuses(db: Db, userId: string) {
  const running = await db.select({ id: runs.projectId }).from(runs).innerJoin(projects, eq(projects.id, runs.projectId))
    .where(and(eq(projects.userId, userId), eq(runs.status, "running")));
  const held = await db.select({ id: queuedMessages.projectId }).from(queuedMessages)
    .innerJoin(projects, eq(projects.id, queuedMessages.projectId))
    .where(and(eq(projects.userId, userId), eq(queuedMessages.held, true)));
  // The latest run of each task: an older failure that was since retried does not count.
  const latest = await db.selectDistinctOn([runs.conversationId], {
    id: runs.projectId, status: runs.status, conversationId: runs.conversationId,
  }).from(runs).innerJoin(projects, eq(projects.id, runs.projectId))
    .where(eq(projects.userId, userId)).orderBy(runs.conversationId, desc(runs.createdAt));
  // A plan can be approved until the next message is sent.
  const planned = await db.select({ id: runEvents.conversationId }).from(runEvents)
    .innerJoin(runs, eq(runs.conversationId, runEvents.conversationId))
    .innerJoin(projects, eq(projects.id, runs.projectId))
    .where(and(eq(projects.userId, userId), sql`${runEvents.type} in ('plan', 'user')`))
    .groupBy(runEvents.conversationId)
    .having(sql`max(${runEvents.id}) filter (where ${runEvents.type} = 'plan')
      > coalesce(max(${runEvents.id}) filter (where ${runEvents.type} = 'user'), 0)`);
  const plans = new Set(planned.map((p) => p.id));

  const found = new Map<string, ProjectStatus>();
  const of = (id: string) => found.get(id) ?? found.set(id, { running: false }).get(id)!;
  for (const { id } of running) of(id).running = true;
  for (const { id, status, conversationId } of latest) {
    if (status === "failed") of(id).needs = "failed";
    else if (status === "done" && plans.has(conversationId!)) of(id).needs = "plan";
  }
  for (const { id } of held) of(id).needs = "message";
  return found;
}

export async function pinProject(db: Db, userId: string, projectId: string, pinned: boolean) {
  await db.update(projects).set({ pinned }).where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
}
