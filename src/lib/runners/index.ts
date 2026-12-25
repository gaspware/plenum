/** Users' own computers: registering, removing and what the settings show. */
import { and, asc, eq, isNull } from "drizzle-orm";

import type { Db } from "@/db";
import { runners, users } from "@/db/schema";
import { hasAccess } from "@/lib/auth/access";
import { hashToken, newToken } from "@/lib/secret-token";

import { connected, disconnect, linkOf } from "./hub";

export const MAX_RUNNERS = 10;

export async function listRunners(db: Db, userId: string) {
  const rows = await db.select({ id: runners.id, name: runners.name, allowMembers: runners.allowMembers, lastSeenAt: runners.lastSeenAt })
    .from(runners).where(and(eq(runners.userId, userId), isNull(runners.revokedAt))).orderBy(asc(runners.createdAt));
  const online = connected();
  return rows.map((row) => ({ ...row, online: online.includes(row.id), problem: linkOf(row.id)?.problem ?? null }));
}

/** Returns the token, which is not stored, or null when the user has too many. */
export async function createRunner(db: Db, userId: string, name: string) {
  if ((await listRunners(db, userId)).length >= MAX_RUNNERS) return null;
  const token = newToken("plenumrun_");
  await db.insert(runners).values({ userId, name, tokenHash: hashToken(token) });
  return token;
}

const own = (userId: string, id: string) => and(eq(runners.id, id), eq(runners.userId, userId));

export async function setAllowMembers(db: Db, userId: string, id: string, allowMembers: boolean) {
  await db.update(runners).set({ allowMembers }).where(own(userId, id));
}

export async function revokeRunner(db: Db, userId: string, id: string) {
  const [row] = await db.update(runners).set({ revokedAt: new Date() }).where(own(userId, id)).returning({ id: runners.id });
  if (row) disconnect(row.id);
}

/** The runner of a token, if it was not removed and its owner still has access to this server. */
export async function findRunner(db: Db, token: string, allowed: Set<string>) {
  const [row] = await db.select({ runner: runners, user: users }).from(runners)
    .innerJoin(users, eq(users.id, runners.userId))
    .where(and(eq(runners.tokenHash, hashToken(token)), isNull(runners.revokedAt)));
  if (!row || !(await hasAccess(db, row.user, allowed))) return null;
  await db.update(runners).set({ lastSeenAt: new Date() }).where(eq(runners.id, row.runner.id));
  return row.runner;
}
