/** For the /api/v1 route handlers, which take an API token instead of a session. */
import { getDb } from "@/db";
import { findTokenUser } from "@/lib/api-tokens";
import { allowedLogins } from "@/lib/config";
import { findProject, type ProjectRole } from "@/lib/projects/sharing";
import { msg } from "@/lib/i18n";

export async function apiUser(request: Request) {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const db = getDb();
  const user = token ? await findTokenUser(db, token, allowedLogins()) : null;
  return user ? { db, user } : null;
}

export const unauthorized = () => new Response(msg("Send a valid API token as a Bearer token."), { status: 401 });
export const notFound = () => new Response("Not found", { status: 404 });

/** The token's user and a project they have the role `need` in, or the response to send instead. */
export async function apiProject(request: Request, id: string, need: ProjectRole) {
  const found = await apiUser(request);
  if (!found) return unauthorized();
  const project = await findProject(found.db, id, found.user.id, need);
  return project ? { ...found, project } : notFound();
}
