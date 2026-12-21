import { getDb } from "@/db";
import { findOwnProject } from "@/lib/agents/project";
import { getCurrentUser } from "@/lib/auth/current-user";

/** For route handlers: the signed-in user and their project, or null. */
export async function ownProject(id: string) {
  const user = await getCurrentUser();
  if (!user) return null;
  const db = getDb();
  const project = await findOwnProject(db, id, user.id);
  return project && { db, user, project };
}
