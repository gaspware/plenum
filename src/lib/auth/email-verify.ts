/**
 * Showing that an account's email is the person's. Sign-in never depends on it, so an upgrade locks
 * nobody out. With SMTP the person confirms from a mail; without it the owner confirms on the Server page.
 */
import { and, eq, isNull } from "drizzle-orm";

import type { Db } from "@/db";
import { users } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";

import type { User } from "./access";

const LASTS_MS = 24 * 60 * 60 * 1000;

/** Signed, so it needs no table, and names the address, so it dies when the address changes. */
export const emailToken = (userId: string, email: string, now = Date.now()) =>
  encrypt(JSON.stringify({ userId, email, until: now + LASTS_MS }), "verify-email");

/**
 * Only the account the link was made for can use it. Otherwise whoever owns the mailbox would be
 * confirming that the address is someone else's.
 */
export async function confirmEmail(db: Db, user: Pick<User, "id">, token: string, now = Date.now()) {
  let claim: { userId: string; email: string; until: number };
  try {
    claim = JSON.parse(decrypt(token, "verify-email"));
  } catch {
    return false;
  }
  if (claim.userId !== user.id || claim.until < now) return false;
  const rows = await db.update(users).set({ emailVerifiedAt: new Date(now) })
    .where(and(eq(users.id, user.id), eq(users.email, claim.email))).returning({ id: users.id });
  return rows.length > 0;
}

/** The owner vouches for a member's address, for servers that cannot send email. */
export async function vouchForEmail(db: Db, userId: string) {
  await db.update(users).set({ emailVerifiedAt: new Date() })
    .where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)));
}
