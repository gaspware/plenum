import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { accessRequests, users } from "@/db/schema";
import type { GitHubUser } from "@/lib/github";

export type User = typeof users.$inferSelect;

/** Whether an existing user may still use Plenum. Nobody may while the allowlist is unset. */
export async function hasAccess(db: Db, user: Pick<User, "githubId" | "login" | "role">, allowed: Set<string>) {
  if (allowed.size === 0) return false;
  if (user.role === "owner" || allowed.has(user.login.toLowerCase())) return true;
  const [approved] = await db.select().from(accessRequests)
    .where(and(eq(accessRequests.githubId, user.githubId), isNotNull(accessRequests.approvedAt)));
  return Boolean(approved);
}

/**
 * Applies the sign-in rules to a GitHub user. Returns the user, or null when refused.
 * A refusal after the owner exists leaves a request the owner can approve.
 */
export async function admit(db: Db, githubUser: GitHubUser, allowed: Set<string>): Promise<User | null> {
  if (allowed.size === 0) return null;
  const { id: githubId, login } = githubUser;
  return db.transaction(async (tx) => {
    // Serialises first sign-ins, so there is only ever one owner.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('plenum:admit'))`);
    const [existing] = await tx.select().from(users).where(eq(users.githubId, githubId));
    const [owner] = await tx.select().from(users).where(eq(users.role, "owner"));
    const role = existing?.role ?? (owner ? "member" : "owner");

    // A first-time user is judged as a member, so even the first owner must be on the allowlist.
    const candidate = { githubId, login, role: existing ? existing.role : ("member" as const) };
    if (!(await hasAccess(tx, candidate, allowed))) {
      if (owner) {
        await tx.insert(accessRequests).values({ githubId, login })
          .onConflictDoUpdate({ target: accessRequests.githubId, set: { login } });
      }
      return null;
    }

    const [user] = await tx.insert(users).values({ githubId, login, role })
      .onConflictDoUpdate({ target: users.githubId, set: { login } })
      .returning();
    return user;
  });
}

export function pendingRequests(db: Db) {
  return db.select().from(accessRequests).where(isNull(accessRequests.approvedAt)).orderBy(accessRequests.createdAt);
}

export async function approveRequest(db: Db, approver: User, githubId: number) {
  if (approver.role !== "owner") return false;
  const rows = await db.update(accessRequests).set({ approvedAt: new Date() })
    .where(eq(accessRequests.githubId, githubId)).returning();
  return rows.length > 0;
}
