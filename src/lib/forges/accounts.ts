import { and, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { forgeAccounts } from "@/db/schema";

import type { OtherForge } from "./config";

/** The user's connected account on one forge, if any. */
export async function findForgeAccount(db: Db, userId: string, forge: OtherForge) {
  const [account] = await db.select({ login: forgeAccounts.login }).from(forgeAccounts)
    .where(and(eq(forgeAccounts.userId, userId), eq(forgeAccounts.forge, forge)));
  return account;
}

export function listForgeAccounts(db: Db, userId: string) {
  return db.select({ forge: forgeAccounts.forge, login: forgeAccounts.login }).from(forgeAccounts)
    .where(eq(forgeAccounts.userId, userId));
}
