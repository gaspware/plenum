import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { accessRequests, identities, invites, sessions, users } from "@/db/schema";
import { allowedForgeLogins, type Provider } from "@/lib/config";
import type { GitHubUser } from "@/lib/github";

export type User = typeof users.$inferSelect;
type Account = { provider: Provider; externalId: number; login: string };

/** Whether an account is on its provider's allowlist or was approved by the owner. `github` is GitHub's allowlist. */
async function listed(db: Db, { provider, externalId, login }: Account, github: Set<string>) {
  const allowed = provider === "github" ? github : allowedForgeLogins(provider);
  if (allowed.has(login.toLowerCase())) return true;
  const [approved] = await db.select().from(accessRequests).where(and(
    eq(accessRequests.provider, provider), eq(accessRequests.externalId, externalId), isNotNull(accessRequests.approvedAt),
  ));
  return Boolean(approved);
}

/** Whether an existing user may still use Plenum. */
export async function hasAccess(
  db: Db, user: Pick<User, "id" | "githubId" | "login" | "role" | "invited">, allowed: Set<string>,
) {
  if (user.role === "owner" || user.invited) return true;
  if (user.githubId !== null && (await listed(db, { provider: "github", externalId: user.githubId, login: user.login }, allowed))) {
    return true;
  }
  for (const identity of await db.select().from(identities).where(eq(identities.userId, user.id))) {
    if (await listed(db, { ...identity, provider: identity.provider as Provider }, allowed)) return true;
  }
  return false;
}

/** Whether work may still start unattended for this user. */
export async function mayRunFor(db: Db, userId: string, allowed: Set<string>) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  return Boolean(user) && hasAccess(db, user, allowed);
}

/** Serialises account creation, so there is only ever one owner. */
export const admitLock = sql`select pg_advisory_xact_lock(hashtext('plenum:admit'))`;

export async function findOwner(db: Db) {
  const [owner] = await db.select().from(users).where(eq(users.role, "owner"));
  return owner ?? null;
}

/**
 * Applies the sign-in rules to an account at a provider. Returns the user, or null when refused.
 * A refusal after the owner exists leaves a request the owner can approve.
 */
export async function admitAccount(db: Db, account: Account, allowed: Set<string>): Promise<User | null> {
  const { provider, externalId, login } = account;
  const github = provider === "github";
  return db.transaction(async (tx) => {
    await tx.execute(admitLock);
    const identity = and(eq(identities.provider, provider), eq(identities.externalId, externalId));
    const [existing] = github
      ? await tx.select().from(users).where(eq(users.githubId, externalId))
      : (await tx.select({ user: users }).from(identities).innerJoin(users, eq(users.id, identities.userId))
          .where(identity)).map((row) => row.user);
    const owner = await findOwner(tx);

    // A first-time user must be listed, even the first owner.
    let ok: boolean;
    if (!existing) ok = await listed(tx, account, allowed);
    else {
      if (!github) await tx.update(identities).set({ login }).where(identity);
      ok = await hasAccess(tx, github ? { ...existing, login } : existing, allowed);
    }
    if (!ok) {
      if (owner) {
        await tx.insert(accessRequests).values({ provider, externalId, login })
          .onConflictDoUpdate({ target: [accessRequests.provider, accessRequests.externalId], set: { login } });
      }
      return null;
    }

    if (existing) {
      if (!github) return existing;
      const [renamed] = await tx.update(users).set({ login }).where(eq(users.id, existing.id)).returning();
      return renamed;
    }
    const [user] = await tx.insert(users)
      .values({ githubId: github ? externalId : null, login, role: owner ? "member" : "owner" }).returning();
    if (!github) await tx.insert(identities).values({ provider, externalId, login, userId: user.id });
    return user;
  });
}

export const admit = (db: Db, githubUser: GitHubUser, allowed: Set<string>) =>
  admitAccount(db, { provider: "github", externalId: githubUser.id, login: githubUser.login }, allowed);

export function pendingRequests(db: Db) {
  return db.select().from(accessRequests).where(isNull(accessRequests.approvedAt)).orderBy(accessRequests.createdAt);
}

const request = (provider: string, externalId: number) =>
  and(eq(accessRequests.provider, provider), eq(accessRequests.externalId, externalId));

export async function approveRequest(db: Db, approver: User, externalId: number, provider = "github") {
  if (approver.role !== "owner") return false;
  const rows = await db.update(accessRequests).set({ approvedAt: new Date() })
    .where(request(provider, externalId)).returning();
  return rows.length > 0;
}

/** People the owner approved who are not on an allowlist, which only the server's settings can change. */
export async function approvedPeople(db: Db, allowed: Set<string>) {
  const rows = await db.select().from(accessRequests).where(isNotNull(accessRequests.approvedAt))
    .orderBy(accessRequests.login);
  return rows.filter((r) =>
    !(r.provider === "github" ? allowed : allowedForgeLogins(r.provider as "gitlab" | "gitea")).has(r.login.toLowerCase()));
}

/** Withdraws an approval and signs the person out. Their projects stay. */
export async function revokeAccess(db: Db, revoker: User, externalId: number, provider = "github") {
  if (revoker.role !== "owner") return false;
  const [user] = provider === "github"
    ? await db.select().from(users).where(eq(users.githubId, externalId))
    : (await db.select({ user: users }).from(identities).innerJoin(users, eq(users.id, identities.userId))
        .where(and(eq(identities.provider, provider), eq(identities.externalId, externalId)))).map((row) => row.user);
  if (user?.role === "owner") return false;
  const rows = await db.delete(accessRequests).where(request(provider, externalId)).returning();
  if (user) await db.delete(sessions).where(eq(sessions.userId, user.id));
  return rows.length > 0;
}

export function invitedPeople(db: Db) {
  return db.select({ id: users.id, login: users.login, email: users.email }).from(users)
    .where(and(eq(users.invited, true), eq(users.role, "member"))).orderBy(users.login);
}

/** Withdraws an email invitation and signs the person out. */
export async function revokeInvited(db: Db, revoker: User, userId: string) {
  if (revoker.role !== "owner") return false;
  const rows = await db.update(users).set({ invited: false })
    .where(and(eq(users.id, userId), eq(users.role, "member"))).returning();
  if (rows.length === 0) return false;
  await db.delete(invites).where(eq(invites.userId, userId));
  await db.delete(sessions).where(eq(sessions.userId, userId));
  return true;
}
