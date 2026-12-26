/** Password-protected, expiring links that show a project's running preview to someone without an account. */
import { and, desc, eq, gt, lte, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { projects, testLinks, users } from "@/db/schema";
import { hasAccess } from "@/lib/auth/access";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { allowedLogins } from "@/lib/config";
import { hashToken, newToken } from "@/lib/secret-token";
import { msg } from "@/lib/i18n";

export const MAX_TEST_LINKS = 2;
export const MIN_LINK_PASSWORD = 8;
export const LINK_HOURS = [1, 24, 72, 168] as const;

/** A message that is safe to show the user. */
export class TestLinkError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The token is returned once and not stored. At most two links per person, so sandboxes don't pile up awake. */
export async function createTestLink(
  db: Db, project: { id: string; userId: string; workspace: string }, password: string, hours: number, now = new Date(),
) {
  if (password.length < MIN_LINK_PASSWORD || password.length > 200) {
    throw new TestLinkError(msg(`The password needs at least ${MIN_LINK_PASSWORD} characters.`));
  }
  if (!(LINK_HOURS as readonly number[]).includes(hours)) throw new TestLinkError(msg("Choose how long the link works."));
  const passwordHash = await hashPassword(password);
  const token = newToken();
  await db.transaction(async (tx) => {
    // Two requests at once take their turns.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('plenum:test-links'))`);
    await tx.delete(testLinks).where(lte(testLinks.expiresAt, now));
    const live = await tx.select({ id: testLinks.id }).from(testLinks)
      .innerJoin(projects, eq(projects.id, testLinks.projectId)).where(eq(projects.userId, project.userId));
    if (live.length >= MAX_TEST_LINKS) {
      throw new TestLinkError(msg(`You have ${MAX_TEST_LINKS} test links already. Revoke one first.`));
    }
    await tx.insert(testLinks).values({
      projectId: project.id, workspace: project.workspace, passwordHash, tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + hours * 3_600_000),
    });
  });
  return token;
}

export const listTestLinks = (db: Db, projectId: string, now = new Date()) =>
  db.select({ id: testLinks.id, createdAt: testLinks.createdAt, expiresAt: testLinks.expiresAt }).from(testLinks)
    .where(and(eq(testLinks.projectId, projectId), gt(testLinks.expiresAt, now))).orderBy(desc(testLinks.createdAt));

export async function revokeTestLink(db: Db, projectId: string, id: string) {
  if (UUID.test(id)) await db.delete(testLinks).where(and(eq(testLinks.id, id), eq(testLinks.projectId, projectId)));
}

export async function findTestLink(db: Db, token: string, now = new Date()) {
  const [link] = await db.select().from(testLinks)
    .where(and(eq(testLinks.tokenHash, hashToken(token)), gt(testLinks.expiresAt, now)));
  return link ?? null;
}

export async function checkTestPassword(db: Db, token: string, password: string) {
  const link = await findTestLink(db, token);
  return link && (await verifyPassword(password, link.passwordHash)) ? link : null;
}

/** What a visitor may reach now, or null once the link or its owner's access is gone. */
export async function testTarget(db: Db, id: string, now = new Date()) {
  if (!UUID.test(id)) return null;
  const [row] = await db.select({ workspace: testLinks.workspace, port: projects.previewPort, owner: users })
    .from(testLinks).innerJoin(projects, eq(projects.id, testLinks.projectId))
    .innerJoin(users, eq(users.id, projects.userId))
    .where(and(eq(testLinks.id, id), gt(testLinks.expiresAt, now)));
  if (!row?.port || !(await hasAccess(db, row.owner, allowedLogins()))) return null;
  return { projectId: row.workspace, port: row.port };
}

/** Checkouts that a live link shows, so they must not be stopped for being idle. */
export async function testedWorkspaces(db: Db, now = new Date()) {
  const rows = await db.select({ workspace: testLinks.workspace }).from(testLinks).where(gt(testLinks.expiresAt, now));
  return rows.map((row) => row.workspace);
}
