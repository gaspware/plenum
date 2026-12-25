/** Email accounts: the first owner, and the people the owner invites. */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { and, eq, gt } from "drizzle-orm";

import type { Db } from "@/db";
import { apiTokens, invites, sessions, users } from "@/db/schema";

import { allowedLogins } from "@/lib/config";

import { admitLock, findOwner, hasAccess, type User } from "./access";
import { hashPassword } from "./password";

const INVITE_MS = 7 * 24 * 60 * 60 * 1000;

/** Proves access to the server: it is printed in the log while there is no owner. */
export const setupCode = () =>
  createHmac("sha256", process.env.APP_ENCRYPTION_KEY ?? "").update("plenum:setup").digest("hex").slice(0, 20);

export function isSetupCode(value: string) {
  const expected = Buffer.from(setupCode());
  const actual = Buffer.from(value.trim().toLowerCase());
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const nameOf = (email: string) => email.split("@")[0];

/** Null once there is an owner. */
export async function createOwner(db: Db, email: string, password: string): Promise<User | null> {
  const passwordHash = await hashPassword(password);
  return db.transaction(async (tx) => {
    await tx.execute(admitLock);
    if (await findOwner(tx)) return null;
    const [user] = await tx.insert(users).values({ email, emailVerifiedAt: new Date(), passwordHash, login: nameOf(email), role: "owner" }).returning();
    return user;
  });
}

/** Marks a link that only replaces a password, so it grants no access the account did not have. */
const RESET = "reset.";
const RESET_MS = 60 * 60 * 1000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("base64url");

/** A one-time link token. For an email that has an account, it sets that account's password. */
export async function createInvite(db: Db, email: string) {
  const [user] = await db.select().from(users).where(eq(users.email, email));
  if (user?.role === "owner") return null;
  const token = await saveLink(db, email, user?.id, randomBytes(32).toString("base64url"), INVITE_MS);
  return { token, existing: user?.login ?? null, unconfirmed: Boolean(user) && !user.emailVerifiedAt };
}

async function saveLink(db: Db, email: string, userId: string | undefined, token: string, lasts: number) {
  await db.delete(invites).where(eq(invites.email, email));
  await db.insert(invites).values({ tokenHash: hashToken(token), email, userId, expiresAt: new Date(Date.now() + lasts) });
  return token;
}

/** For "Forgot password?": a short-lived link, only for someone who can sign in with a password now. */
export async function createReset(db: Db, email: string) {
  const [user] = await db.select().from(users).where(eq(users.email, email));
  if (!user?.passwordHash || !(await hasAccess(db, user, allowedLogins()))) return null;
  return saveLink(db, email, user.id, RESET + randomBytes(32).toString("base64url"), RESET_MS);
}

const open = (token: string) => and(eq(invites.tokenHash, hashToken(token)), gt(invites.expiresAt, new Date()));

export async function findInvite(db: Db, token: string) {
  const [invite] = await db.select().from(invites).where(open(token));
  return invite ?? null;
}

/** Spends the link. Null when it is used, expired, or the email has been taken since. */
export async function acceptInvite(db: Db, token: string, password: string): Promise<User | null> {
  // Hashing is slow on purpose, so a made-up token must not reach it.
  if (!(await findInvite(db, token))) return null;
  const passwordHash = await hashPassword(password);
  return db.transaction(async (tx) => {
    await tx.execute(admitLock);
    const [invite] = await tx.delete(invites).where(open(token)).returning();
    if (!invite) return null;
    if (invite.userId) {
      await tx.delete(sessions).where(eq(sessions.userId, invite.userId));
      await tx.delete(apiTokens).where(eq(apiTokens.userId, invite.userId));
      // Either the link was mailed to the address, or the owner made it for that address.
      const confirmed = { passwordHash, emailVerifiedAt: new Date() };
      const [user] = await tx.update(users).set(token.startsWith(RESET) ? confirmed : { ...confirmed, invited: true })
        .where(and(eq(users.id, invite.userId), eq(users.email, invite.email))).returning();
      return user ?? null;
    }
    const [user] = await tx.insert(users)
      .values({
        email: invite.email, emailVerifiedAt: new Date(), passwordHash, login: nameOf(invite.email), invited: true,
      })
      .onConflictDoNothing({ target: users.email }).returning();
    return user ?? null;
  });
}
