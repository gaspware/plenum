/** Whether an emergency stop is in force. Kept apart from the stopping itself, which needs the engine. */
import { and, eq, isNotNull, or } from "drizzle-orm";

import type { Db } from "@/db";
import { users } from "@/db/schema";

/** Who has stopped what covers this person's projects: themselves or the server's owner. */
export async function stopsFor(db: Db, userId: string) {
  return db.select({ id: users.id }).from(users)
    .where(and(isNotNull(users.stoppedAt), or(eq(users.id, userId), eq(users.role, "owner"))));
}

export const isStopped = async (db: Db, userId: string) => (await stopsFor(db, userId)).length > 0;
