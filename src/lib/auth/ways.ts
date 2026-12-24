import { count, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { identities, passkeys } from "@/db/schema";

import type { User } from "./access";

/** How many ways the user has to sign in. */
export async function signInWays(db: Db, user: User) {
  const [[linked], [keys]] = await Promise.all([
    db.select({ n: count() }).from(identities).where(eq(identities.userId, user.id)),
    db.select({ n: count() }).from(passkeys).where(eq(passkeys.userId, user.id)),
  ]);
  return (user.githubId === null ? 0 : 1) + (user.passwordHash ? 1 : 0) + linked.n + keys.n;
}
