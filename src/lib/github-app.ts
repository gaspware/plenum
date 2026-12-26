/** Repository access through the GitHub App. */
import { createSign } from "node:crypto";

import { GitHubAuthError } from "./github";
import { msg } from "@/lib/i18n";

export type Repository = {
  id: number;
  installationId: number;
  fullName: string;
  defaultBranch: string;
  private: boolean;
  /** ISO time of the last push; null for an empty repository. */
  pushedAt: string | null;
};

export interface GitHubAppClient {
  /** Repositories the user can access that an installation of the app includes. */
  listRepositories(userToken: string): Promise<Repository[]>;
  /** A read-only installation token for one repository. */
  createCloneToken(installationId: number, repositoryId: number): Promise<string>;
  revokeToken(token: string): Promise<void>;
}

export interface BranchClient {
  /** The repository's branch names, as the user sees them. */
  listBranches(userToken: string, repository: string): Promise<string[]>;
}

/** An account the app is installed on, where a repository could be created. */
export type Owner = {
  installationId: number;
  login: string;
  organization: boolean;
  /** Whether the installation has a permission that allows creating repositories. */
  canCreate: boolean;
  /** The installation's settings on GitHub, where new permissions are accepted. */
  settingsUrl: string;
};

export type NewRepository = { name: string; description: string; private: boolean };

export interface RepositoryCreator {
  listOwners(userToken: string): Promise<Owner[]>;
  /** Created as the user, with a first commit so there is a branch to work from. Resolves to its id and name. */
  createRepository(userToken: string, owner: Owner, repository: NewRepository): Promise<{ id: number; fullName: string }>;
}

export type FailedCheck = { name: string; log: string };

export interface CiClient {
  /** The commit's failed checks, each with the end of its log or its summary. */
  failedChecks(installationId: number, repositoryId: number, repository: string, sha: string): Promise<FailedCheck[]>;
}

export interface PublishClient extends GitHubAppClient {
  /** An installation token that can write one repository's contents. */
  createPushToken(installationId: number, repositoryId: number): Promise<string>;
  /** The newest pull request from the branch, open or not. */
  findPullRequest(userToken: string, repository: string, branch: string): Promise<PullRequest | null>;
  /** The branch's commit on GitHub; null when the branch is not there. */
  branchHead(userToken: string, repository: string, branch: string): Promise<string | null>;
  deleteBranch(userToken: string, repository: string, branch: string): Promise<void>;
  /** Opened as the user. Resolves to its URL. */
  createPullRequest(
    userToken: string,
    repository: string,
    pull: { head: string; base: string; title: string; body: string },
  ): Promise<string>;
}

export type PullRequest = {
  url: string;
  number: number;
  state: "open" | "merged" | "closed";
  draft: boolean;
  /** The last commit of the pull request. */
  sha: string;
};

export type Comment = { author: string; body: string };
export type Issue = { number: number; title: string; body: string; isPull: boolean; comments: Comment[] };

export interface IssueClient {
  /** The name people mention the app by. */
  appSlug(): Promise<string>;
  /** An installation token that can read and comment on one repository's issues and pull requests. */
  createIssueToken(installationId: number, repositoryId: number): Promise<string>;
  /** A read-only installation token for one repository. */
  createCloneToken(installationId: number, repositoryId: number): Promise<string>;
  revokeToken(token: string): Promise<void>;
  /** The pull request's branch, and whether it lives in another repository. */
  getPull(token: string, repository: string, number: number): Promise<{ branch: string; fork: boolean }>;
  canWrite(token: string, repository: string, login: string): Promise<boolean>;
  /** The title, body and newest comments of an issue or pull request. `token` may be the user's. */
  getIssue(token: string, repository: string, number: number, isPull?: boolean): Promise<Issue>;
  listIssues?(token: string, repository: string): Promise<OpenIssue[]>;
  /** `replyTo` is a review comment, to answer in its thread. */
  createComment(
    token: string, repository: string, number: number, body: string, replyTo?: number, isPull?: boolean,
  ): Promise<void>;
}

export type OpenIssue = { number: number; title: string; isPull: boolean };
export const MAX_COMMENTS = 20;

/** GitHub refused the request; the message is safe to show to the user. */
export class GitHubRequestError extends Error {}

/** The server's GitHub App settings are wrong; the message is safe to show to the user. */
export class GitHubConfigError extends Error {}

/** The short-lived JWT that authenticates as the app itself. */
export function appJwt(appId: string, privateKey: string, now = Date.now()) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const seconds = Math.floor(now / 1000);
  // Backdated a minute for clock drift; GitHub allows ten minutes at most.
  const body = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: seconds - 60, exp: seconds + 540, iss: appId })}`;
  // Environment variables often carry the PEM's newlines as "\n".
  const key = privateKey.replaceAll("\\n", "\n");
  try {
    return `${body}.${createSign("RSA-SHA256").update(body).sign(key, "base64url")}`;
  } catch {
    throw new GitHubConfigError(
      msg("GITHUB_APP_PRIVATE_KEY cannot be read. Set the whole .pem file, on one line with \\n for each line break."),
    );
  }
}

export async function api(path: string, token: string, init: { method?: string; body?: object } = {}) {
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
  if (response.status === 401) throw new GitHubAuthError(msg("GitHub rejected the token"));
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    const reason = detail?.errors?.[0]?.message ?? detail?.message ?? path;
    throw new GitHubRequestError(msg(`GitHub request failed: ${response.status} ${reason}`));
  }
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

async function installationToken(installationId: number, repositoryId: number, permissions: Record<string, string>) {
  const { token } = await asApp(`/app/installations/${installationId}/access_tokens`, {
    method: "POST",
    body: { repository_ids: [repositoryId], permissions },
  });
  return token as string;
}

function appToken() {
  const { GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY } = process.env;
  if (!GITHUB_APP_ID || !GITHUB_APP_PRIVATE_KEY) {
    throw new GitHubConfigError(msg("Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY, then restart Plenum."));
  }
  return appJwt(GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY);
}

/** A request as the app itself. A refusal here is the server's fault, not the user's sign-in. */
async function asApp(path: string, init?: Parameters<typeof api>[2]) {
  try {
    return await api(path, appToken(), init);
  } catch (error) {
    if (!(error instanceof GitHubAuthError)) throw error;
    throw new GitHubConfigError(
      msg("GitHub rejected the app's credentials. Check that GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY belong to the same app."),
    );
  }
}

type ApiComment = { user: { login: string } | null; body: string | null; created_at: string };

/** Asks GitHub who the app is, which only works with the right ID and key. */
export async function checkApp() {
  await asApp("/app");
}

let slug: string | undefined;

export const encodeRef = (branch: string) => branch.split("/").map(encodeURIComponent).join("/");

const MAX_CHECKS = 3;
export const FAILED_CONCLUSIONS = ["failure", "timed_out", "startup_failure"];

/** The end of an Actions job log, where the error usually is. Empty when GitHub no longer has it. */
export async function jobLog(repository: string, jobId: number, token: string) {
  // The redirect to the log's storage drops the Authorization header.
  const response = await fetch(`https://api.github.com/repos/${repository}/actions/jobs/${jobId}/logs`, {
    signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${token}`, "User-Agent": "Plenum" },
  });
  return response.ok ? (await response.text()).slice(-6_000) : "";
}

export const githubApp: PublishClient & CiClient & IssueClient & BranchClient & RepositoryCreator = {
  async appSlug() {
    return (slug ??= (await asApp("/app")).slug as string);
  },

  createIssueToken: (installationId, repositoryId) =>
    installationToken(installationId, repositoryId, { issues: "write", pull_requests: "write" }),

  async canWrite(token, repository, login) {
    const { permission } = await api(`/repos/${repository}/collaborators/${encodeURIComponent(login)}/permission`, token);
    // "maintain" is reported as "write".
    return permission === "admin" || permission === "write";
  },

  async getPull(token, repository, number) {
    const { head } = await api(`/repos/${repository}/pulls/${number}`, token);
    // `repo` is null once a fork is deleted.
    return { branch: head.ref, fork: head.repo?.full_name !== repository };
  },

  async listIssues(token, repository) {
    // GitHub lists pull requests among the issues.
    const found: { number: number; title: string; pull_request?: unknown }[] =
      await api(`/repos/${repository}/issues?state=open&sort=updated&per_page=100`, token);
    return found.map((issue) => ({ number: issue.number, title: issue.title, isPull: Boolean(issue.pull_request) }));
  },

  async getIssue(token, repository, number) {
    const base = `/repos/${repository}`;
    const issue = await api(`${base}/issues/${number}`, token);
    // Oldest first only, so the newest are on the last two pages.
    const last = Math.ceil(issue.comments / MAX_COMMENTS);
    const comments: ApiComment[] = [];
    for (let page = Math.max(1, last - 1); page <= last; page++) {
      comments.push(...await api(`${base}/issues/${number}/comments?per_page=${MAX_COMMENTS}&page=${page}`, token));
    }
    if (issue.pull_request) {
      const query = `sort=created&direction=desc&per_page=${MAX_COMMENTS}`;
      comments.push(...await api(`${base}/pulls/${number}/comments?${query}`, token));
    }
    return {
      number,
      title: issue.title,
      body: issue.body ?? "",
      isPull: Boolean(issue.pull_request),
      comments: comments
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .slice(-MAX_COMMENTS)
        .map((c) => ({ author: c.user?.login ?? "ghost", body: c.body ?? "" })),
    };
  },

  async createComment(token, repository, number, body, replyTo) {
    const path = replyTo ? `pulls/${number}/comments/${replyTo}/replies` : `issues/${number}/comments`;
    await api(`/repos/${repository}/${path}`, token, { method: "POST", body: { body } });
  },

  async listBranches(userToken, repository) {
    const names: string[] = [];
    // A thousand is more than a dropdown can use.
    for (let page = 1; page <= 10; page++) {
      const batch: { name: string }[] = await api(`/repos/${repository}/branches?per_page=100&page=${page}`, userToken);
      names.push(...batch.map((b) => b.name));
      if (batch.length < 100) break;
    }
    return names;
  },

  async listOwners(userToken) {
    const installations = await pages<{
      id: number; suspended_at: string | null; html_url: string;
      account: { login: string; type: string }; permissions: Record<string, string>;
    }>("/user/installations", userToken, "installations");
    return installations
      .filter((installation) => !installation.suspended_at)
      .map(({ id, account, permissions, html_url }) => ({
        installationId: id,
        login: account.login,
        organization: account.type === "Organization",
        canCreate: permissions.repository_creation === "write" || permissions.administration === "write",
        settingsUrl: html_url,
      }));
  },

  async createRepository(userToken, owner, repository) {
    const path = owner.organization ? `/orgs/${owner.login}/repos` : "/user/repos";
    const created = await api(path, userToken, { method: "POST", body: { ...repository, auto_init: true } });
    return { id: created.id, fullName: created.full_name };
  },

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
          const repositories = await pages<{
            id: number; full_name: string; default_branch: string; private: boolean; pushed_at: string | null;
          }>(
            `/user/installations/${installationId}/repositories`,
            userToken,
            "repositories",
          );
          return repositories.map((r) => ({
            id: r.id,
            installationId,
            fullName: r.full_name,
            defaultBranch: r.default_branch,
            private: r.private,
            pushedAt: r.pushed_at,
          }));
        }),
    );
    // Most recently pushed first: that is usually the one being looked for.
    return lists.flat().sort((a, b) =>
      (b.pushedAt ?? "").localeCompare(a.pushedAt ?? "") || a.fullName.localeCompare(b.fullName));
  },

  createCloneToken: (installationId, repositoryId) => installationToken(installationId, repositoryId, { contents: "read" }),
  createPushToken: (installationId, repositoryId) => installationToken(installationId, repositoryId, { contents: "write" }),

  async failedChecks(installationId, repositoryId, repository, sha) {
    const token = await installationToken(installationId, repositoryId, { actions: "read", checks: "read" });
    try {
      const { check_runs } = await api(`/repos/${repository}/commits/${sha}/check-runs?per_page=100`, token);
      const failed = (check_runs as {
        id: number; name: string; conclusion: string | null; app: { slug: string } | null;
        output: { title: string | null; summary: string | null; text: string | null };
      }[]).filter((run) => FAILED_CONCLUSIONS.includes(run.conclusion ?? ""));
      return await Promise.all(failed.slice(0, MAX_CHECKS).map(async (run) => {
        const { title, summary, text } = run.output;
        const log = run.app?.slug === "github-actions" ? await jobLog(repository, run.id, token) : "";
        return { name: run.name, log: log || [title, summary, text].filter(Boolean).join("\n").slice(0, 4_000) };
      }));
    } finally {
      await this.revokeToken(token).catch((e: Error) => console.error("Token revoke failed:", e.message));
    }
  },

  async findPullRequest(userToken, repository, branch) {
    const head = encodeURIComponent(`${repository.split("/")[0]}:${branch}`);
    const [pull] = await api(`/repos/${repository}/pulls?state=all&sort=created&direction=desc&head=${head}`, userToken);
    return pull ? {
      url: pull.html_url,
      number: pull.number,
      state: pull.merged_at ? "merged" : pull.state,
      draft: Boolean(pull.draft),
      sha: pull.head.sha,
    } : null;
  },

  async branchHead(userToken, repository, branch) {
    // Matches by prefix, so a missing branch is an empty list and not an error.
    const refs: { ref: string; object: { sha: string } }[] =
      await api(`/repos/${repository}/git/matching-refs/heads/${encodeRef(branch)}`, userToken);
    return refs.find((r) => r.ref === `refs/heads/${branch}`)?.object.sha ?? null;
  },

  async deleteBranch(userToken, repository, branch) {
    await api(`/repos/${repository}/git/refs/heads/${encodeRef(branch)}`, userToken, { method: "DELETE" });
  },

  async createPullRequest(userToken, repository, pull) {
    const created = await api(`/repos/${repository}/pulls`, userToken, { method: "POST", body: pull });
    return created.html_url;
  },

  async revokeToken(token) {
    await api("/installation/token", token, { method: "DELETE" });
  },
};
