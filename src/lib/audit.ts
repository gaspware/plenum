/** Who did what in which project, and when. */
import { desc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { auditEvents } from "@/db/schema";

type Project = { id: string; userId: string; repository: string };

/** Never throws: the action has already happened and must not be reported as failed. */
export async function recordAudit(db: Db, project: Project, type: typeof auditEvents.$inferInsert.type, detail = "") {
  try {
    await db.insert(auditEvents)
      .values({ userId: project.userId, projectId: project.id, repository: project.repository, type, detail });
  } catch (error) {
    console.error("Audit entry failed:", type, project.id, error instanceof Error ? error.message : error);
  }
}

/** The newest entries first. */
export function listAudit(db: Db, userId: string) {
  return db.select().from(auditEvents).where(eq(auditEvents.userId, userId)).orderBy(desc(auditEvents.id)).limit(500);
}
