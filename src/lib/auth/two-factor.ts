import { and, eq, isNull, lt, or, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { users } from "@/db/schema";
import { decrypt } from "@/lib/crypto";

import { hashCode, matchingStep } from "./totp";

export const secretPurpose = (userId: string) => `totp:${userId}`;

/** Spends an authenticator code or a recovery code. Each works once, also for requests sent together. */
export async function spendSecondFactor(db: Db, userId: string, code: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user?.totpSecret || !user.totpEnabledAt) return false;
  const step = matchingStep(decrypt(user.totpSecret, secretPurpose(userId)), code.replace(/\s/g, ""), user.totpLastStep);
  if (step !== null) {
    const rows = await db.update(users).set({ totpLastStep: step })
      .where(and(eq(users.id, userId), or(isNull(users.totpLastStep), lt(users.totpLastStep, step))))
      .returning({ id: users.id });
    return rows.length > 0;
  }
  const hash = hashCode(code);
  const rows = await db.update(users)
    .set({ recoveryCodes: sql`${users.recoveryCodes} - ${hash}::text` })
    .where(and(eq(users.id, userId), sql`${users.recoveryCodes} ? ${hash}::text`))
    .returning({ id: users.id });
  return rows.length > 0;
}
