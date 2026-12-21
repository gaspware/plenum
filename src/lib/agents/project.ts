import { and, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects } from "@/db/schema";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The project, only if this user owns it. */
export async function findOwnProject(db: Db, id: string, userId: string) {
  if (!UUID.test(id)) return null;
  const [project] = await db.select().from(projects).where(and(eq(projects.id, id), eq(projects.userId, userId)));
  return project ?? null;
}
