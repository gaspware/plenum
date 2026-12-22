import { and, desc, eq, ne } from "drizzle-orm";

import type { Db } from "@/db";
import { ciFailures } from "@/db/schema";

/** The latest CI failures on the working branch that no later check has closed. */
export function listFailures(db: Db, projectId: string) {
  return db.select({
    id: ciFailures.id, check: ciFailures.check, sha: ciFailures.sha, status: ciFailures.status, reason: ciFailures.reason,
  }).from(ciFailures)
    .where(and(eq(ciFailures.projectId, projectId), ne(ciFailures.status, "passed")))
    .orderBy(desc(ciFailures.createdAt)).limit(5);
}
