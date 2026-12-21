import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { githubTokens } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";
import { GitHubAuthError, type GitHubClient, type UserTokens } from "@/lib/github";

const REFRESH_MARGIN_MS = 5 * 60 * 1000;

/** The stored GitHub authorization is gone; GitHub actions stop until the user signs in again. */
export class ReauthRequiredError extends Error {
  constructor() {
    super("Sign in with GitHub again");
  }
}

export async function saveUserTokens(db: Db, userId: string, tokens: UserTokens) {
  const values = {
    accessToken: encrypt(tokens.accessToken, `access:${userId}`),
    refreshToken: encrypt(tokens.refreshToken, `refresh:${userId}`),
    accessExpiresAt: tokens.accessExpiresAt,
    refreshExpiresAt: tokens.refreshExpiresAt,
  };
  await db.insert(githubTokens).values({ userId, ...values })
    .onConflictDoUpdate({ target: githubTokens.userId, set: values });
}

/** Call when GitHub answers 401 to a stored token. */
export async function deleteUserTokens(db: Db, userId: string) {
  await db.delete(githubTokens).where(eq(githubTokens.userId, userId));
}

/** A user access token that is valid for at least five more minutes. */
export async function getUserToken(db: Db, userId: string, client: GitHubClient) {
  const token = await db.transaction(async (tx) => {
    // Refresh tokens are single use: the row lock stops two requests from spending the same one.
    const [row] = await tx.select().from(githubTokens).where(eq(githubTokens.userId, userId)).for("update");
    if (!row) return null;
    if (row.accessExpiresAt.getTime() - Date.now() > REFRESH_MARGIN_MS) {
      return decrypt(row.accessToken, `access:${userId}`);
    }
    try {
      const fresh = await client.refresh(decrypt(row.refreshToken, `refresh:${userId}`));
      await saveUserTokens(tx, userId, fresh);
      return fresh.accessToken;
    } catch (error) {
      // An outage keeps the stored tokens for a later attempt.
      if (!(error instanceof GitHubAuthError)) throw error;
      await deleteUserTokens(tx, userId);
      return null;
    }
  });
  if (token === null) throw new ReauthRequiredError();
  return token;
}
