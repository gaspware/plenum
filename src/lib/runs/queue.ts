/** Messages that wait for their project to be free: the user's own first, then GitHub mentions. */
import { and, asc, eq, isNotNull } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { conversations, projects, queuedMessages, runs, type PendingPull } from "@/db/schema";
import { redact } from "@/lib/agents/redact";
import { preparePull, type PullDeps } from "@/lib/issues/branch";
import { saveImages, type Upload } from "@/lib/images";
import { projectEnv } from "@/lib/variables";

import { findConversation, holdProject, isRunActive, onIdle, RunActiveError, startRun, type RunDeps } from "./engine";
import { emit } from "./events";
import { addQueued, countQueued, MAX_QUEUED, nextQueued, takeQueued, type Queued } from "./followups";

export class QueueFullError extends Error {
  constructor() {
    super(`${MAX_QUEUED} messages are already waiting. Remove one first.`);
    this.name = "QueueFullError";
  }
}

/** The conversation whose run is going, if a run is what keeps the project busy. */
async function runningConversation(db: Db, projectId: string) {
  const [run] = await db.select().from(runs).where(and(eq(runs.projectId, projectId), eq(runs.status, "running")));
  return run?.conversationId;
}

/** Stores a chat message for later, and starts it at once if the project turns out to be free. */
export async function enqueue(
  deps: QueueDeps,
  projectId: string,
  input: {
    conversationId?: string; message: string; mode: "plan" | "implement"; kind: "steer" | "next";
    images: Upload[]; imageIds: string[];
  },
) {
  const { db } = deps;
  if ((await countQueued(db, projectId)) >= MAX_QUEUED) throw new QueueFullError();
  const text = redact((await projectEnv(db, projectId)).scrub(input.message));
  const conversation =
    (input.conversationId ? await findConversation(db, projectId, input.conversationId) : undefined) ??
    (await db.insert(conversations).values({ projectId, title: text.slice(0, 80) }).returning())[0];
  const saved = await saveImages(db, conversation.id, input.images);
  // Only the running conversation's run can take instructions.
  const steers = input.kind === "steer" && (await runningConversation(db, projectId)) === conversation.id;
  await addQueued(db, {
    projectId, conversationId: conversation.id, text, mode: input.mode, kind: steers ? "steer" : "next",
    imageIds: [...input.imageIds, ...saved.map((image) => image.id)],
  });
  await startNext(projectId, deps);
  return conversation.id;
}

/** Sends a waiting or held message: into its conversation's run, or as soon as the project is free. */
export async function sendQueued(deps: QueueDeps, projectId: string, id: string) {
  const { db } = deps;
  const row = await takeQueued(db, projectId, id);
  if (!row) return false;
  const running = await runningConversation(db, projectId);
  if (running) {
    await addQueued(db, { ...row, held: false, kind: running === row.conversationId ? "steer" : "next" });
  } else if (!(await startFollowUp(deps, row))) {
    await addQueued(db, { ...row, held: false, kind: "next" });
  }
  return true;
}

/** Returns null, leaving the caller to keep the message, when the project is busy. */
async function startFollowUp(deps: QueueDeps, { projectId, conversationId, text, mode, imageIds }: Queued) {
  const [project] = await deps.db.select().from(projects).where(eq(projects.id, projectId));
  try {
    return await startRun(deps, { projectId, userId: project.userId, conversationId, message: text, mode, imageIds });
  } catch (error) {
    if (error instanceof RunActiveError) return null;
    throw error;
  }
}

/** Creates the conversation now, so it can be linked to before its run starts. */
export async function queueRun(
  db: Db, projectId: string, title: string, message: string, pendingPull?: PendingPull,
) {
  const [conversation] = await db.insert(conversations)
    .values({ projectId, title: title.slice(0, 80), pendingMessage: redact(message), pendingPull }).returning();
  if (isRunActive(projectId)) {
    await emit(db, conversation.id, { type: "notice", text: "Waiting for the current run to finish." });
  }
  return conversation.id;
}

export type QueueDeps = RunDeps & Partial<Pick<PullDeps, "app" | "git">>;

/** Starts the oldest waiting message, unless the project is busy. */
export async function startNext(
  projectId: string,
  deps: QueueDeps = { db: getDb() },
): Promise<Awaited<ReturnType<typeof startRun>> | null> {
  const { db } = deps;
  if (isRunActive(projectId)) return null;
  const waiting = await nextQueued(db, projectId);
  if (waiting) {
    const row = await takeQueued(db, projectId, waiting.id);
    if (!row) return null;
    const started = await startFollowUp(deps, row).catch(async (error: unknown) => {
      // Kept, and held so that a broken message is not retried forever.
      await addQueued(db, { ...row, held: true });
      throw error;
    });
    if (!started) {
      await addQueued(db, row);
    }
    return started;
  }
  const [next] = await db.select().from(conversations)
    .where(and(eq(conversations.projectId, projectId), isNotNull(conversations.pendingMessage)))
    .orderBy(asc(conversations.createdAt)).limit(1);
  if (!next) return null;
  const { pendingMessage, pendingPull } = next;
  // Claimed, so that two callers cannot start it twice.
  const [claimed] = await db.update(conversations).set({ pendingMessage: null, pendingPull: null })
    .where(and(eq(conversations.id, next.id), isNotNull(conversations.pendingMessage))).returning();
  if (!claimed) return null;
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  try {
    if (pendingPull) {
      if (isRunActive(projectId)) throw new RunActiveError();
      // Held, so that no run starts while the branch changes.
      const release = await holdProject(projectId);
      let ready = false;
      try {
        ready = await preparePull(deps, project, next.id, pendingPull);
      } finally {
        release();
      }
      if (!ready) return startNext(projectId, deps);
    }
    return await startRun(deps, { projectId, userId: project.userId, conversationId: next.id, message: pendingMessage! });
  } catch (error) {
    if (!(error instanceof RunActiveError)) throw error;
    await db.update(conversations).set({ pendingMessage, pendingPull }).where(eq(conversations.id, next.id));
    return null;
  }
}

/** Starts waiting messages now and whenever a project becomes free. */
export async function startQueued(deps: QueueDeps = { db: getDb() }) {
  const next = (projectId: string) =>
    void startNext(projectId, deps).catch((e: Error) => console.error("Queued run failed:", e.message));
  onIdle("queue", next);
  const mentioned = await deps.db.selectDistinct({ projectId: conversations.projectId }).from(conversations)
    .where(isNotNull(conversations.pendingMessage));
  const queued = await deps.db.selectDistinct({ projectId: queuedMessages.projectId }).from(queuedMessages)
    .where(eq(queuedMessages.held, false));
  const waiting = [...new Map([...queued, ...mentioned].map((row) => [row.projectId, row])).values()];
  for (const { projectId } of waiting) next(projectId);
}
