import { eq } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { runs } from "@/db/schema";
import { Sandboxes } from "@/sandbox";

import { emit } from "./events";

/** At startup no run can still be running: mark them interrupted and end their leftover commands. */
export async function recoverRuns(db: Db = getDb(), sandbox: Pick<Sandboxes, "stop"> = new Sandboxes()) {
  const interrupted = await db.update(runs).set({ status: "stopped" }).where(eq(runs.status, "running")).returning();
  for (const { projectId, conversationId } of interrupted) {
    if (conversationId) {
      await emit(db, conversationId, { type: "notice", text: "The run was interrupted by an app restart." });
      await emit(db, conversationId, { type: "status", status: "stopped" });
    }
    // Not awaited: an unreachable Docker must not delay startup.
    void sandbox.stop(projectId).catch((e: Error) => console.error("Could not stop the sandbox:", e.message));
  }
}
