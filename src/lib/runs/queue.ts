/** Messages that wait for their checkout or a sandbox to be free: the user's own first, then GitHub mentions. */
import { randomUUID } from "node:crypto";

import { and, asc, eq, isNotNull } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { conversations, projects, queuedMessages, runs, workspaces, type PendingPull } from "@/db/schema";
import type { Mode } from "@/lib/commands";
import { redact } from "@/lib/agents/redact";
import { preparePull, type PullDeps } from "@/lib/issues/branch";
import { pushAfter, type AutopilotDeps } from "@/lib/issues/autopilot";
import { saveImages, type Upload } from "@/lib/images";
import { addWorkspace, createConversation, type Project } from "@/lib/workspaces";
import { projectEnv } from "@/lib/variables";

import {
  atCapacity, findConversation, holdCheckout, isRunActive, onIdle, RunActiveError, startRun, taskSlots, type RunDeps,
} from "./engine";
import { emit } from "./events";
import { addQueued, countQueued, listReady, MAX_QUEUED, takeQueued, type Queued } from "./followups";

export class QueueFullError extends Error {
  constructor() {
    super(`${MAX_QUEUED} messages are already waiting. Remove one first.`);
    this.name = "QueueFullError";
  }
}

async function isRunning(db: Db, conversationId: string) {
  return (await db.$count(runs, and(eq(runs.conversationId, conversationId), eq(runs.status, "running")))) > 0;
}

/** Stores a chat message for later, and starts it at once if the project turns out to be free. */
export async function enqueue(
  deps: QueueDeps,
  projectId: string,
  input: {
    conversationId?: string; message: string; mode: Mode; kind: "steer" | "next";
    images: Upload[]; imageIds: string[];
  },
) {
  const { db } = deps;
  if ((await countQueued(db, projectId)) >= MAX_QUEUED) throw new QueueFullError();
  const text = redact((await projectEnv(db, projectId)).scrub(input.message));
  const conversation =
    (input.conversationId ? await findConversation(db, projectId, input.conversationId) : undefined) ??
    (await createConversation(db, projectId, { title: text.slice(0, 80) }));
  const saved = await saveImages(db, conversation.id, input.images);
  // Only the running conversation's run can take instructions, and a command needs a run of its own.
  const steers = input.kind === "steer" && input.mode === "implement" && (await isRunning(db, conversation.id));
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
  const workspace = (await findConversation(db, projectId, row.conversationId))?.workspaceId ?? projectId;
  if (isRunActive(workspace)) {
    await addQueued(db, { ...row, held: false, kind: row.mode === "implement" && (await isRunning(db, row.conversationId)) ? "steer" : "next" });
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

/** The checkout for a mention: the one already on the pull request's branch, else a new one. */
async function mentionWorkspace(db: Db, projectId: string, branch?: string) {
  if (!branch) return undefined;
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  if (project.workingBranch === branch) return null;
  const [found] = await db.select().from(workspaces)
    .where(and(eq(workspaces.projectId, projectId), eq(workspaces.branch, branch))).limit(1);
  if (found) return found.id;
  const id = randomUUID();
  await addWorkspace(db, projectId, id, branch, branch);
  return id;
}

/** Creates the conversation now, so it can be linked to before its run starts. */
export async function queueRun(
  db: Db, projectId: string, title: string, message: string, pendingPull?: PendingPull,
) {
  const conversation = await createConversation(
    db, projectId, { title: title.slice(0, 80), pendingMessage: redact(message), pendingPull },
    await mentionWorkspace(db, projectId, pendingPull?.branch),
  );
  const [project] = await db.select({ userId: projects.userId }).from(projects).where(eq(projects.id, projectId));
  if (isRunActive(conversation.workspaceId ?? projectId) || atCapacity() || !(await taskSlots(db, project.userId))) {
    await emit(db, conversation.id, { type: "notice", text: "Waiting for a running task to finish." });
  }
  return conversation.id;
}

export type QueueDeps = RunDeps & Partial<Pick<PullDeps, "app" | "git">> & { publish?: AutopilotDeps };

/** Starts the oldest waiting message whose checkout is free, unless every sandbox is busy. */
export async function startNext(
  projectId: string,
  deps: QueueDeps = { db: getDb() },
): Promise<Awaited<ReturnType<typeof startRun>> | null> {
  const { db } = deps;
  if (atCapacity()) return null;
  // Checked before anything changes a checkout for a mention.
  const [owner] = await db.select({ userId: projects.userId }).from(projects).where(eq(projects.id, projectId));
  if (owner && !(await taskSlots(db, owner.userId))) return null;
  const waiting = (await listReady(db, projectId)).find((m) => !isRunActive(m.workspace));
  if (waiting) {
    const row = await takeQueued(db, projectId, waiting.id);
    if (!row) return null;
    const started = await startFollowUp(deps, row).catch(async (error: unknown) => {
      // Kept, and held so that a broken message is not retried forever.
      await addQueued(db, { ...row, held: true });
      throw error;
    });
    if (!started) await addQueued(db, row);
    return started;
  }
  const mentions = await db.select().from(conversations)
    .where(and(eq(conversations.projectId, projectId), isNotNull(conversations.pendingMessage)))
    .orderBy(asc(conversations.createdAt));
  const next = mentions.find((c) => !isRunActive(c.workspaceId ?? projectId));
  if (!next) return null;
  const { pendingMessage, pendingPull, workspaceId } = next;
  // Claimed, so that two callers cannot start it twice.
  const [claimed] = await db.update(conversations).set({ pendingMessage: null, pendingPull: null })
    .where(and(eq(conversations.id, next.id), isNotNull(conversations.pendingMessage))).returning();
  if (!claimed) return null;
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  try {
    if (pendingPull) {
      // Held, so that no run starts while the branch changes.
      const release = await holdCheckout(projectId, workspaceId ?? projectId);
      let ready = false;
      try {
        ready = await preparePull(deps, project as Project, next.id, pendingPull, workspaceId);
      } finally {
        release();
      }
      if (!ready) return startNext(projectId, deps);
    }
    const after = pendingPull?.autopilot
      ? pushAfter(deps.db, project as Project, workspaceId, pendingPull, deps.publish)
      : undefined;
    return await startRun(
      { ...deps, unattended: true, after },
      { projectId, userId: project.userId, conversationId: next.id, message: pendingMessage! },
    );
  } catch (error) {
    if (!(error instanceof RunActiveError)) throw error;
    await db.update(conversations).set({ pendingMessage, pendingPull }).where(eq(conversations.id, next.id));
    return null;
  }
}

/** Starts waiting messages now and whenever a checkout or a sandbox becomes free. */
export async function startQueued(deps: QueueDeps = { db: getDb() }) {
  const startAll = async (first?: string) => {
    const mentioned = await deps.db.selectDistinct({ projectId: conversations.projectId }).from(conversations)
      .where(isNotNull(conversations.pendingMessage));
    const queued = await deps.db.selectDistinct({ projectId: queuedMessages.projectId }).from(queuedMessages)
      .where(eq(queuedMessages.held, false));
    const waiting = new Set([...queued, ...mentioned].map((row) => row.projectId));
    // The project that just became free goes first; others may have been waiting for its sandbox.
    for (const projectId of first && waiting.has(first) ? [first, ...waiting] : waiting) {
      while (await startNext(projectId, deps));
    }
  };
  const next = (projectId?: string) =>
    void startAll(projectId).catch((e: Error) => console.error("Queued run failed:", e.message));
  onIdle("queue", next);
  next();
}
