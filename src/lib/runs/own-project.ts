import { getDb } from "@/db";
import { findOwnProject } from "@/lib/agents/project";
import { getCurrentUser } from "@/lib/auth/current-user";
import { checkoutOf, prepareCheckout } from "@/lib/workspaces";

import { findConversation } from "./engine";

/** For route handlers: the signed-in user and their project, or null. */
export async function ownProject(id: string) {
  const user = await getCurrentUser();
  if (!user) return null;
  const db = getDb();
  const project = await findOwnProject(db, id, user.id);
  return project && { db, user, project };
}

/**
 * The same, seen from the checkout of the request's `?conversation=`, cloned first if it is new.
 * Without one, the project's first checkout.
 */
export async function ownCheckout(id: string, request: Request) {
  const own = await ownProject(id);
  if (!own) return null;
  const conversationId = new URL(request.url).searchParams.get("conversation");
  const conversation = conversationId ? await findConversation(own.db, own.project.id, conversationId) : null;
  if (conversationId && !conversation) return null;
  const project = await checkoutOf(own.db, own.project, conversation?.workspaceId);
  await prepareCheckout(own.db, project);
  return { ...own, project };
}
