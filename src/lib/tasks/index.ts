/** A project's tasks: each conversation, the checkout it works in and what it is doing. */
import { and, desc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, queuedMessages, runs, workspaces } from "@/db/schema";
import { holdCheckout, notifyIdle, RunActiveError, isRunActive } from "@/lib/runs/engine";
import type { Project } from "@/lib/workspaces";
import { Sandboxes } from "@/sandbox";
import { msg } from "@/lib/i18n";

export type Task = {
  id: string;
  title: string;
  branch: string;
  /** Works in the project's first checkout, which other tasks can share. */
  shared: boolean;
  /** "failed": its latest run did. */
  state: "running" | "waiting" | "failed" | "idle";
  /** Set while its result is being compared with another's. */
  compareId?: string | null;
  model?: string;
};

export async function listTasks(db: Db, project: Project): Promise<Task[]> {
  const rows = await db.select({
    id: conversations.id, title: conversations.title, workspaceId: conversations.workspaceId,
    pending: conversations.pendingMessage, branch: workspaces.branch,
    compareId: conversations.compareId, model: conversations.model,
  }).from(conversations)
    .leftJoin(workspaces, eq(workspaces.id, conversations.workspaceId))
    .where(eq(conversations.projectId, project.id)).orderBy(desc(conversations.createdAt));
  const running = new Set((await db.select({ id: runs.conversationId }).from(runs)
    .where(and(eq(runs.projectId, project.id), eq(runs.status, "running")))).map((r) => r.id));
  const latest = await db.selectDistinctOn([runs.conversationId], { id: runs.conversationId, status: runs.status }).from(runs)
    .where(eq(runs.projectId, project.id)).orderBy(runs.conversationId, desc(runs.createdAt));
  const failed = new Set(latest.filter((r) => r.status === "failed").map((r) => r.id));
  const queued = new Set((await db.select({ id: queuedMessages.conversationId }).from(queuedMessages)
    .where(and(eq(queuedMessages.projectId, project.id), eq(queuedMessages.held, false)))).map((r) => r.id));
  return rows.map(({ id, title, workspaceId, pending, branch, compareId, model }) => ({
    ...(compareId && { compareId }),
    ...(model && { model: `${model.provider}/${model.model}` }),
    id,
    title,
    branch: branch ?? project.workingBranch,
    shared: !workspaceId,
    state: running.has(id) ? "running" : queued.has(id) || pending !== null ? "waiting" : failed.has(id) ? "failed" : "idle",
  }));
}

export const MAX_TITLE = 80;

export async function renameTask(db: Db, projectId: string, conversationId: string, title: string) {
  const rows = await db.update(conversations).set({ title: title.slice(0, MAX_TITLE) })
    .where(and(eq(conversations.projectId, projectId), eq(conversations.id, conversationId)))
    .returning({ id: conversations.id });
  return rows.length > 0;
}

/**
 * Removes a conversation, and its checkout when no other conversation uses it: the sandbox and
 * every file in it go too. The project's first checkout always stays.
 */
export async function deleteTask(
  db: Db, projectId: string, conversationId: string, sandboxes: Pick<Sandboxes, "remove"> = new Sandboxes(),
) {
  const [conversation] = await db.select().from(conversations)
    .where(and(eq(conversations.projectId, projectId), eq(conversations.id, conversationId)));
  if (!conversation) return false;
  const { workspaceId } = conversation;
  const workspace = workspaceId ?? projectId;
  const [run] = await db.select().from(runs).where(and(eq(runs.conversationId, conversationId), eq(runs.status, "running")));
  if (run || (workspaceId && isRunActive(workspace))) throw new RunActiveError(msg("Stop the task before deleting it."));
  if (!workspaceId) {
    await db.delete(conversations).where(eq(conversations.id, conversationId));
    return true;
  }
  const release = await holdCheckout(projectId, workspace);
  try {
    const used = await db.$count(conversations, eq(conversations.workspaceId, workspaceId));
    if (used > 1) {
      await db.delete(conversations).where(eq(conversations.id, conversationId));
    } else {
      await sandboxes.remove(workspaceId);
      // The conversation goes with it.
      await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    }
  } finally {
    release();
    notifyIdle(projectId);
  }
  return true;
}
