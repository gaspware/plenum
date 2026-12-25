/**
 * How the preview origin learns who is asking. Plenum hands the browser a short-lived ticket, which the
 * preview server trades for its own cookie. Both carry the Plenum session, so signing out ends previews.
 */
import type { Db } from "@/db";
import { hasAccess } from "@/lib/auth/access";
import { findSessionUser } from "@/lib/auth/session";
import { allowedLogins } from "@/lib/config";
import { decrypt, encrypt } from "@/lib/crypto";
import { findProject } from "@/lib/projects/sharing";
import { checkoutOf } from "@/lib/workspaces";

const TICKET_SECONDS = 60;

/** `workspace` is the checkout to show; the project's first when left out. */
export type Grant = { session: string; projectId: string; workspace?: string };

export function createTicket(grant: Grant, path: string, now = Date.now()) {
  return encrypt(JSON.stringify({ ...grant, path, expires: now + TICKET_SECONDS * 1000 }), "preview-ticket");
}

export function readTicket(ticket: string, now = Date.now()) {
  try {
    const value = JSON.parse(decrypt(ticket, "preview-ticket")) as Grant & { path: string; expires: number };
    return value.expires > now ? value : null;
  } catch {
    return null;
  }
}

export const sealGrant = ({ session, projectId, workspace }: Grant) => encrypt(JSON.stringify({ session, projectId, workspace }), "preview-cookie");

export function openGrant(cookie: string): Grant | null {
  try {
    return JSON.parse(decrypt(cookie, "preview-cookie")) as Grant;
  } catch {
    return null;
  }
}

/** The cookie of a visitor who gave a test link's password. It names the link, never a session. */
export const sealTest = (testLink: string) => encrypt(JSON.stringify({ testLink }), "preview-test");

export function openTest(cookie: string): string | null {
  try {
    return (JSON.parse(decrypt(cookie, "preview-test")) as { testLink: string }).testLink;
  } catch {
    return null;
  }
}

/** A path on the preview origin, never another site. */
export function safePath(path: string | null) {
  return path && /^\/(?![/\\])/.test(path) && !/[\r\n\t]/.test(path) ? path : "/";
}

/** The project, if the grant's session is still signed in, still allowed, and may edit it. */
export async function grantedProject(db: Db, grant: Grant) {
  const user = await findSessionUser(db, grant.session);
  if (!user || !(await hasAccess(db, user, allowedLogins()))) return null;
  const project = await findProject(db, grant.projectId, user.id, "editor");
  return project && checkoutOf(db, project, grant.workspace).catch(() => null);
}
