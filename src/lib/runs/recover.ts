import { eq } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { ciFailures, plans, runs } from "@/db/schema";
import { alertInBackground } from "@/lib/alerts";
import { Sandboxes } from "@/sandbox";

import { emit } from "./events";
import { holdQueued } from "./followups";

/** At startup no run can still be running: mark them interrupted and end their leftover commands. */
export async function recoverRuns(db: Db = getDb(), sandbox: Pick<Sandboxes, "stop"> = new Sandboxes()) {
  const interrupted = await db.update(runs).set({ status: "stopped" }).where(eq(runs.status, "running")).returning();
  await db.update(ciFailures).set({ status: "stopped", reason: "The app restarted." })
    .where(eq(ciFailures.status, "repairing"));
  // Nothing is building either.
  await db.update(plans).set({ status: "approved" }).where(eq(plans.status, "building"));
  for (const { projectId, workspaceId, conversationId } of interrupted) {
    const workspace = workspaceId ?? projectId;
    if (conversationId) {
      await emit(db, conversationId, { type: "notice", text: "The run was interrupted by an app restart." });
      await emit(db, conversationId, { type: "status", status: "stopped" });
    }
    await holdQueued(db, projectId, workspace);
    alertInBackground(db, { projectId, conversationId, alert: "interrupted" });
    // Not awaited: an unreachable Docker must not delay startup.
    void sandbox.stop(workspace).catch((e: Error) => console.error("Could not stop the sandbox:", e.message));
  }
}
