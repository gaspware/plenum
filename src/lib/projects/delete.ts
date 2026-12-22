import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects, workspaces } from "@/db/schema";
import { holdProject } from "@/lib/runs/engine";
import { Sandboxes } from "@/sandbox";

/**
 * Removes the sandbox and volume, then every stored row (conversations, runs and usage cascade).
 * The audit trail stays. If the sandbox cannot be removed, the project stays too, to try again.
 */
export async function deleteProject(db: Db, projectId: string, sandboxes: Pick<Sandboxes, "remove"> = new Sandboxes()) {
  const release = await holdProject(projectId);
  try {
    const others = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.projectId, projectId));
    for (const { id } of others) await sandboxes.remove(id);
    await sandboxes.remove(projectId);
    await db.delete(projects).where(eq(projects.id, projectId));
  } finally {
    release();
  }
}
