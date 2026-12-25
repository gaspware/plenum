/** Connecting a GitLab or Gitea account to a signed-in user. */
import { GitHubAuthError, type GitHubClient, type UserTokens } from "@/lib/github";

import { FORGE_NAMES, requireForge, type OtherForge } from "./config";
import { forgeRequest } from "./http";
import { msg } from "@/lib/i18n";

export type ForgeClient = GitHubClient & { forge: OtherForge; redirectUri: string; authorizeUrl(state: string): URL };

const SCOPES: Record<OtherForge, string> = {
  gitlab: "api write_repository",
  // Gitea grants everything for a scope it does not know, so these are spelled as it documents them.
  gitea: "read:user write:repository write:issue write:organization",
};

export function forgeClient(forge: OtherForge): ForgeClient {
  const redirectUri = new URL(`/api/forges/${forge}/callback`, process.env.APP_URL).href;

  async function tokens(params: Record<string, string>): Promise<UserTokens> {
    const { url, clientId, clientSecret } = requireForge(forge);
    const path = forge === "gitlab" ? "/oauth/token" : "/login/oauth/access_token";
    const response = await fetch(`${url}${path}`, {
      method: "POST",
      headers: { Accept: "application/json", "User-Agent": "Plenum" },
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, ...params }),
    });
    // A refused grant is a 400 or 401; anything else is an outage.
    if (response.status === 400 || response.status === 401) {
      throw new GitHubAuthError(`${FORGE_NAMES[forge]} refused the token request`);
    }
    if (!response.ok) throw new Error(`${FORGE_NAMES[forge]} token request failed: ${response.status}`);
    const body = await response.json();
    if (!body.access_token || !body.refresh_token) throw new GitHubAuthError(msg("No refresh token was returned"));
    const inSeconds = (seconds: number) => new Date(Date.now() + seconds * 1000);
    return {
      accessToken: body.access_token,
      refreshToken: body.refresh_token,
      accessExpiresAt: inSeconds(body.expires_in ?? 3600),
      // Neither says when the refresh token ends.
      refreshExpiresAt: inSeconds(30 * 24 * 3600),
    };
  }

  return {
    forge,
    redirectUri,
    authorizeUrl(state) {
      const { url, clientId } = requireForge(forge);
      const authorize = new URL(`${url}${forge === "gitlab" ? "/oauth/authorize" : "/login/oauth/authorize"}`);
      for (const [key, value] of Object.entries({
        client_id: clientId, redirect_uri: redirectUri, response_type: "code", state, scope: SCOPES[forge],
      })) authorize.searchParams.set(key, value);
      return authorize;
    },
    exchangeCode: (code) => tokens({ grant_type: "authorization_code", code }),
    refresh: (refreshToken) => tokens({ grant_type: "refresh_token", refresh_token: refreshToken }),
    async getUser(accessToken) {
      const user = await forgeRequest(forge, "/user", accessToken);
      return forge === "gitlab"
        ? { id: user.id, login: user.username, name: user.name, email: user.public_email || null }
        : { id: user.id, login: user.login, name: user.full_name, email: user.email };
    },
  };
}
