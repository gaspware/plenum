import { and, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects, queuedMessages, runs, schedules, type ProjectKind } from "@/db/schema";
import { claudeConfig } from "@/sandbox/config";

/** What a new project is. "claude" only where the server has Claude Code turned on. */
export const newProjectKind = (chosen: unknown): ProjectKind =>
  chosen === "claude" && claudeConfig().enabled ? "claude" : "plenum";

export class KindError extends Error {}

/**
 * Switches what a project is. Nothing is deleted, so switching back finds it all again. Becoming a
 * Claude Code project also holds what would start an agent on its own: queued messages and schedules.
 */
export async function setProjectKind(db: Db, projectId: string, kind: ProjectKind) {
  if (kind === "claude") {
    if (!claudeConfig().enabled) throw new KindError("Claude Code is not turned on.");
    const [busy] = await db.select({ id: runs.id }).from(runs)
      .where(and(eq(runs.projectId, projectId), eq(runs.status, "running"))).limit(1);
    if (busy) throw new KindError("Stop the running tasks first, or wait for them.");
    await db.update(queuedMessages).set({ held: true }).where(eq(queuedMessages.projectId, projectId));
    await db.update(schedules).set({ enabled: false }).where(eq(schedules.projectId, projectId));
  }
  await db.update(projects).set({ kind }).where(eq(projects.id, projectId));
}
