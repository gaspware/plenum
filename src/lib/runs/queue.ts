/** Messages that wait for their project to be free, oldest first. */
import { and, asc, eq, isNotNull } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { conversations, projects } from "@/db/schema";
import { redact } from "@/lib/agents/redact";

import { isRunActive, onIdle, RunActiveError, startRun, type RunDeps } from "./engine";
import { emit } from "./events";

/** Creates the conversation now, so it can be linked to before its run starts. */
export async function queueRun(db: Db, projectId: string, title: string, message: string) {
  const [conversation] = await db.insert(conversations)
    .values({ projectId, title: title.slice(0, 80), pendingMessage: redact(message) }).returning();
  if (isRunActive(projectId)) {
    await emit(db, conversation.id, { type: "notice", text: "Waiting for the current run to finish." });
  }
  return conversation.id;
}

/** Starts the oldest waiting message, unless the project is busy. */
export async function startNext(projectId: string, deps: RunDeps = { db: getDb() }) {
  const { db } = deps;
  if (isRunActive(projectId)) return null;
  const [next] = await db.select().from(conversations)
    .where(and(eq(conversations.projectId, projectId), isNotNull(conversations.pendingMessage)))
    .orderBy(asc(conversations.createdAt)).limit(1);
  if (!next) return null;
  const message = next.pendingMessage!;
  // Claimed, so that two callers cannot start it twice.
  const [claimed] = await db.update(conversations).set({ pendingMessage: null })
    .where(and(eq(conversations.id, next.id), isNotNull(conversations.pendingMessage))).returning();
  if (!claimed) return null;
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  try {
    return await startRun(deps, { projectId, userId: project.userId, conversationId: next.id, message });
  } catch (error) {
    if (!(error instanceof RunActiveError)) throw error;
    await db.update(conversations).set({ pendingMessage: message }).where(eq(conversations.id, next.id));
    return null;
  }
}

/** Starts waiting messages now and whenever a project becomes free. */
export async function startQueued(deps: RunDeps = { db: getDb() }) {
  const next = (projectId: string) =>
    void startNext(projectId, deps).catch((e: Error) => console.error("Queued run failed:", e.message));
  onIdle("queue", next);
  const waiting = await deps.db.selectDistinct({ projectId: conversations.projectId }).from(conversations)
    .where(isNotNull(conversations.pendingMessage));
  for (const { projectId } of waiting) next(projectId);
}
