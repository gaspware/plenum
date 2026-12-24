import { getDb } from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { findProject, type ProjectRole } from "@/lib/projects/sharing";
import { checkoutOf, prepareCheckout } from "@/lib/workspaces";

import { findConversation } from "./engine";

/**
 * For route handlers: the signed-in user and a project they have the role `need` in, or null.
 * Only routes that ask for less are open to the people a project is shared with.
 */
export async function ownProject(id: string, need: ProjectRole = "owner") {
  const user = await getCurrentUser();
  if (!user) return null;
  const db = getDb();
  const project = await findProject(db, id, user.id, need);
  return project && { db, user, project };
}

/**
 * The same, seen from the checkout of the request's `?conversation=`, cloned first if it is new.
 * Without one, the project's first checkout.
 */
export async function ownCheckout(id: string, request: Request, need: ProjectRole = "owner") {
  const own = await ownProject(id, need);
  if (!own) return null;
  const conversationId = new URL(request.url).searchParams.get("conversation");
  const conversation = conversationId ? await findConversation(own.db, own.project.id, conversationId) : null;
  if (conversationId && !conversation) return null;
  const project = await checkoutOf(own.db, own.project, conversation?.workspaceId);
  await prepareCheckout(own.db, project);
  return { ...own, project };
}
