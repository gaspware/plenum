/** Tells a coordinator's chat how its tasks ended. No model is called, so waiting costs nothing. */
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { boardTasks, coordinatorChats, runEvents, type CoordinatorMessage } from "@/db/schema";

const ENDED = ["opened", "changes", "unchanged", "failed", "stopped"] as const;
const OUTCOMES: Record<(typeof ENDED)[number], string> = {
  opened: "opened a pull request",
  changes: "left changes to review",
  unchanged: "finished without changing anything",
  failed: "failed",
  stopped: "was stopped",
};
const MAX_ANSWER = 600;

/** The lead agent's last words in a task's conversation. */
export async function lastAnswer(db: Db, conversationId: string) {
  const [event] = await db.select({ payload: runEvents.payload }).from(runEvents)
    .where(and(
      eq(runEvents.conversationId, conversationId), eq(runEvents.type, "text"),
      sql`${runEvents.payload}->>'slot' = 'orchestrator'`,
    ))
    .orderBy(desc(runEvents.id)).limit(1);
  return (event?.payload as { text?: string } | undefined)?.text ?? "";
}

/** Appends in the database, so that a report and a message cannot overwrite each other. */
export async function appendMessages(db: Db, projectId: string, messages: CoordinatorMessage[]) {
  await db.insert(coordinatorChats).values({ projectId, messages }).onConflictDoUpdate({
    target: coordinatorChats.projectId,
    set: { messages: sql`${coordinatorChats.messages} || excluded.messages` },
  });
}

/** Adds a report for each task that ended since the last call. Safe to call at any time. */
export async function reportTasks(db: Db, projectId: string) {
  const tasks = await db.update(boardTasks).set({ reportedAt: new Date() }).where(and(
    eq(boardTasks.projectId, projectId), eq(boardTasks.coordinator, true), isNull(boardTasks.reportedAt),
    inArray(boardTasks.status, [...ENDED]),
  )).returning();
  const reports: CoordinatorMessage[] = [];
  for (const task of tasks) {
    const answer = task.conversationId ? await lastAnswer(db, task.conversationId) : "";
    const said = (task.status === "failed" && task.reason) || answer;
    const cut = said.length > MAX_ANSWER ? `${said.slice(0, MAX_ANSWER)}…` : said;
    reports.push({
      role: "report",
      content: [
        `"${task.prompt.split("\n")[0].slice(0, 72)}" ${OUTCOMES[task.status as keyof typeof OUTCOMES]}.`,
        task.pullRequest,
        task.conversationId && `[Open the task](/projects/${projectId}?conversation=${task.conversationId})`,
        cut && `> ${cut.split("\n").join("\n> ")}`,
      ].filter(Boolean).join("\n\n"),
    });
  }
  if (reports.length) await appendMessages(db, projectId, reports);
}
