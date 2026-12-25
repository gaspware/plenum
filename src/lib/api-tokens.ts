/** Tokens that let scripts act as a user, through /api/v1. */
import { and, desc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { apiTokens, users } from "@/db/schema";
import { hasAccess } from "@/lib/auth/access";
import { hashToken, newToken } from "@/lib/secret-token";

export const MAX_API_TOKENS = 20;

export function listApiTokens(db: Db, userId: string) {
  return db.select({ id: apiTokens.id, name: apiTokens.name, createdAt: apiTokens.createdAt, lastUsedAt: apiTokens.lastUsedAt })
    .from(apiTokens).where(eq(apiTokens.userId, userId)).orderBy(desc(apiTokens.createdAt));
}

/** Returns the token, which is not stored, or null when the user has too many. */
export async function createApiToken(db: Db, userId: string, name: string) {
  if ((await listApiTokens(db, userId)).length >= MAX_API_TOKENS) return null;
  const token = newToken("plenum_");
  await db.insert(apiTokens).values({ userId, name, tokenHash: hashToken(token) });
  return token;
}

export async function deleteApiToken(db: Db, userId: string, id: string) {
  await db.delete(apiTokens).where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId)));
}

/** The user of a token, if they still have access to this server. */
export async function findTokenUser(db: Db, token: string, allowed: Set<string>) {
  const [row] = await db.select({ user: users, id: apiTokens.id, name: apiTokens.name }).from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId)).where(eq(apiTokens.tokenHash, hashToken(token)));
  if (!row || !(await hasAccess(db, row.user, allowed))) return null;
  await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.id));
  return { ...row.user, tokenName: row.name };
}
