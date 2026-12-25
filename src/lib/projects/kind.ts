import { and, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects, queuedMessages, runs, schedules, type ProjectKind } from "@/db/schema";
import { enabledAgents } from "@/sandbox/config";
import { msg } from "@/lib/i18n";

/** What a new project is. "terminal" only where the server has a terminal agent turned on. */
export const newProjectKind = (chosen: unknown): ProjectKind =>
  chosen === "terminal" && enabledAgents().length ? "terminal" : "plenum";

export class KindError extends Error {}

/**
 * Switches what a project is. Nothing is deleted, so switching back finds it all again. Becoming a
 * terminal project also holds what would start an agent on its own: queued messages and schedules.
 */
export async function setProjectKind(db: Db, projectId: string, kind: ProjectKind) {
  if (kind === "terminal") {
    if (!enabledAgents().length) throw new KindError(msg("Terminal agents are not turned on."));
    const [busy] = await db.select({ id: runs.id }).from(runs)
      .where(and(eq(runs.projectId, projectId), eq(runs.status, "running"))).limit(1);
    if (busy) throw new KindError(msg("Stop the running tasks first, or wait for them."));
    await db.update(queuedMessages).set({ held: true }).where(eq(queuedMessages.projectId, projectId));
    await db.update(schedules).set({ enabled: false }).where(eq(schedules.projectId, projectId));
  }
  await db.update(projects).set({ kind }).where(eq(projects.id, projectId));
}
