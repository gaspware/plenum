/** Who did what in which project, and when. */
import { and, desc, eq, ne } from "drizzle-orm";

import type { Db } from "@/db";
import { auditEvents } from "@/db/schema";

/** Without `id`, the entry is about the account and no project. */
type Project = { id?: string; userId: string; repository?: string };

/** Never throws: the action has already happened and must not be reported as failed. */
export async function recordAudit(db: Db, project: Project, type: typeof auditEvents.$inferInsert.type, detail = "", actor = "") {
  try {
    await db.insert(auditEvents)
      .values({ userId: project.userId, projectId: project.id ?? null, repository: project.repository ?? "", type, detail, actor });
  } catch (error) {
    console.error("Audit entry failed:", type, project.id, error instanceof Error ? error.message : error);
  }
}

export type AuditType = (typeof auditEvents.type.enumValues)[number];

/** The newest entries first, across all of the user's projects. */
export function listAudit(db: Db, userId: string, { type, repository }: { type?: string; repository?: string } = {}) {
  const known = auditEvents.type.enumValues.find((value) => value === type);
  return db.select().from(auditEvents).where(and(
    eq(auditEvents.userId, userId),
    known && eq(auditEvents.type, known),
    repository ? eq(auditEvents.repository, repository) : undefined,
  )).orderBy(desc(auditEvents.id)).limit(500);
}

export const auditedRepositories = async (db: Db, userId: string) =>
  (await db.selectDistinct({ repository: auditEvents.repository }).from(auditEvents)
    .where(and(eq(auditEvents.userId, userId), ne(auditEvents.repository, ""))).orderBy(auditEvents.repository))
    .map((row) => row.repository);
