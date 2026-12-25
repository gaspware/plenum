import { msg } from "@/lib/i18n";
import { and, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { forgeAccounts, githubTokens } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";
import { FORGE_NAMES, type OtherForge } from "@/lib/forges/config";
import { GitHubAuthError, type GitHubClient, type UserTokens } from "@/lib/github";

const REFRESH_MARGIN_MS = 5 * 60 * 1000;

/** The stored authorization is gone; actions there stop until the user signs in or connects again. */
export class ReauthRequiredError extends Error {
  constructor(forge?: OtherForge) {
    super(forge ? msg(`Connect ${FORGE_NAMES[forge]} again in Settings`) : msg("Sign in with GitHub again"));
  }
}

/** A client that names a forge keeps its tokens with that connected account. */
type TokenClient = GitHubClient & { forge?: OtherForge };

const account = (userId: string, forge: OtherForge) =>
  and(eq(forgeAccounts.userId, userId), eq(forgeAccounts.forge, forge));

const sealed = (userId: string, tokens: UserTokens, forge?: OtherForge) => {
  const scope = forge ? `${forge}:` : "";
  return {
    accessToken: encrypt(tokens.accessToken, `${scope}access:${userId}`),
    refreshToken: encrypt(tokens.refreshToken, `${scope}refresh:${userId}`),
    accessExpiresAt: tokens.accessExpiresAt,
    refreshExpiresAt: tokens.refreshExpiresAt,
  };
};

export async function saveUserTokens(db: Db, userId: string, tokens: UserTokens) {
  const values = sealed(userId, tokens);
  await db.insert(githubTokens).values({ userId, ...values })
    .onConflictDoUpdate({ target: githubTokens.userId, set: values });
}

/** Stores a connected account, replacing the user's earlier one on that forge. */
export async function saveForgeAccount(
  db: Db, userId: string, forge: OtherForge, who: { id: number; login: string }, tokens: UserTokens,
) {
  const values = { externalId: who.id, login: who.login, ...sealed(userId, tokens, forge) };
  await db.insert(forgeAccounts).values({ userId, forge, ...values })
    .onConflictDoUpdate({ target: [forgeAccounts.userId, forgeAccounts.forge], set: values });
}

/** Call when the forge answers 401 to a stored token. Without `forge`, it is GitHub's. */
export async function deleteUserTokens(db: Db, userId: string, forge?: OtherForge) {
  if (forge) await db.delete(forgeAccounts).where(account(userId, forge));
  else await db.delete(githubTokens).where(eq(githubTokens.userId, userId));
}

/** A user access token that is valid for at least five more minutes. */
export async function getUserToken(db: Db, userId: string, client: TokenClient) {
  const { forge } = client;
  const scope = forge ? `${forge}:` : "";
  const token = await db.transaction(async (tx) => {
    // Refresh tokens are single use: the row lock stops two requests from spending the same one.
    const [row] = forge
      ? await tx.select().from(forgeAccounts).where(account(userId, forge)).for("update")
      : await tx.select().from(githubTokens).where(eq(githubTokens.userId, userId)).for("update");
    if (!row) return null;
    if (row.accessExpiresAt.getTime() - Date.now() > REFRESH_MARGIN_MS) {
      return decrypt(row.accessToken, `${scope}access:${userId}`);
    }
    try {
      const fresh = await client.refresh(decrypt(row.refreshToken, `${scope}refresh:${userId}`));
      if (forge) await tx.update(forgeAccounts).set(sealed(userId, fresh, forge)).where(account(userId, forge));
      else await saveUserTokens(tx, userId, fresh);
      return fresh.accessToken;
    } catch (error) {
      // An outage keeps the stored tokens for a later attempt.
      if (!(error instanceof GitHubAuthError)) throw error;
      await deleteUserTokens(tx, userId, forge);
      return null;
    }
  });
  if (token === null) throw new ReauthRequiredError(forge);
  return token;
}
