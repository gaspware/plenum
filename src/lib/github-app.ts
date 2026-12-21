/** Repository access through the GitHub App. */
import { createSign } from "node:crypto";

import { GitHubAuthError } from "./github";

export type Repository = {
  id: number;
  installationId: number;
  fullName: string;
  defaultBranch: string;
};

export interface GitHubAppClient {
  /** Repositories the user can access that an installation of the app includes. */
  listRepositories(userToken: string): Promise<Repository[]>;
  /** A read-only installation token for one repository. */
  createCloneToken(installationId: number, repositoryId: number): Promise<string>;
  revokeToken(token: string): Promise<void>;
}

/** The short-lived JWT that authenticates as the app itself. */
export function appJwt(appId: string, privateKey: string, now = Date.now()) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const seconds = Math.floor(now / 1000);
  // Backdated a minute for clock drift; GitHub allows ten minutes at most.
  const body = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: seconds - 60, exp: seconds + 540, iss: appId })}`;
  // Environment variables often carry the PEM's newlines as "\n".
  const key = privateKey.replaceAll("\\n", "\n");
  return `${body}.${createSign("RSA-SHA256").update(body).sign(key, "base64url")}`;
}

async function api(path: string, token: string, init: { method?: string; body?: object } = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    method: init.method,
    body: init.body && JSON.stringify(init.body),
    signal: AbortSignal.timeout(10_000),
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "Plenum",
    },
  });
  if (response.status === 401) throw new GitHubAuthError("GitHub rejected the token");
  if (!response.ok) throw new Error(`GitHub request failed: ${response.status} ${path}`);
  return response.status === 204 ? undefined : response.json();
}

async function pages<T>(path: string, token: string, key: string): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; ; page++) {
    const batch: T[] = (await api(`${path}?per_page=100&page=${page}`, token))[key];
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

export const githubApp: GitHubAppClient = {
  async listRepositories(userToken) {
    const installations = await pages<{ id: number; suspended_at: string | null }>(
      "/user/installations",
      userToken,
      "installations",
    );
    const lists = await Promise.all(
      installations
        .filter((installation) => !installation.suspended_at)
        .map(async ({ id: installationId }) => {
          const repositories = await pages<{ id: number; full_name: string; default_branch: string }>(
            `/user/installations/${installationId}/repositories`,
            userToken,
            "repositories",
          );
          return repositories.map((r) => ({
            id: r.id,
            installationId,
            fullName: r.full_name,
            defaultBranch: r.default_branch,
          }));
        }),
    );
    return lists.flat().sort((a, b) => a.fullName.localeCompare(b.fullName));
  },

  async createCloneToken(installationId, repositoryId) {
    const { GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY } = process.env;
    if (!GITHUB_APP_ID || !GITHUB_APP_PRIVATE_KEY) {
      throw new Error("Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY");
    }
    const { token } = await api(
      `/app/installations/${installationId}/access_tokens`,
      appJwt(GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY),
      { method: "POST", body: { repository_ids: [repositoryId], permissions: { contents: "read" } } },
    );
    return token;
  },

  async revokeToken(token) {
    await api("/installation/token", token, { method: "DELETE" });
  },
};
