import { msg } from "@/lib/i18n";
export type UserTokens = {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
};

export type GitHubUser = { id: number; login: string; name?: string | null; email?: string | null };

export interface GitHubClient {
  exchangeCode(code: string, redirectUri: string): Promise<UserTokens>;
  refresh(refreshToken: string): Promise<UserTokens>;
  getUser(accessToken: string): Promise<GitHubUser>;
}

/** GitHub refused the grant or token. Network and server errors are not this. */
export class GitHubAuthError extends Error {}

async function requestTokens(params: Record<string, string>): Promise<UserTokens> {
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
    body: new URLSearchParams({
      client_id: process.env.GITHUB_APP_CLIENT_ID!,
      client_secret: process.env.GITHUB_APP_CLIENT_SECRET!,
      ...params,
    }),
  });
  if (!response.ok) throw new Error(msg(`GitHub token request failed: ${response.status}`));
  // OAuth errors arrive with status 200.
  const body = await response.json();
  if (body.error) throw new GitHubAuthError(msg(`GitHub refused the token request: ${body.error}`));
  if (!body.access_token || !body.refresh_token) {
    throw new GitHubAuthError(msg("The GitHub App must have expiring user tokens enabled"));
  }
  const inSeconds = (seconds: number) => new Date(Date.now() + seconds * 1000);
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    accessExpiresAt: inSeconds(body.expires_in),
    refreshExpiresAt: inSeconds(body.refresh_token_expires_in),
  };
}

export const github: GitHubClient = {
  exchangeCode: (code, redirectUri) => requestTokens({ code, redirect_uri: redirectUri }),
  refresh: (refreshToken) => requestTokens({ grant_type: "refresh_token", refresh_token: refreshToken }),
  async getUser(accessToken) {
    const response = await fetch("https://api.github.com/user", {
      signal: AbortSignal.timeout(10_000),
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${accessToken}`,
        "User-Agent": "Plenum",
      },
    });
    if (response.status === 401) throw new GitHubAuthError(msg("GitHub rejected the user token"));
    if (!response.ok) throw new Error(msg(`GitHub user request failed: ${response.status}`));
    const { id, login, name, email } = await response.json();
    return { id, login, name, email };
  },
};
