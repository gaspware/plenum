/** Gitea's REST API behind the same interfaces as GitHub's. Its shapes are close to GitHub's. */
import { FAILED_CONCLUSIONS, GitHubRequestError, MAX_COMMENTS, type PullRequest } from "@/lib/github-app";
import { encodeRef } from "@/lib/github-app";
import type { Hub } from "@/lib/github-hub";
import type { Check, CheckState, Comment, IssueSummary, Pull, PullSummary } from "@/lib/ui/hub";

import { requireForge } from "./config";
import { allPages, forgeRequest, optional, type Request } from "./http";
import type { ForgeApp, HubApi } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any -- The forge's answers are read field by field. */
const request = (path: string, token: string, init?: Request): Promise<any> => forgeRequest("gitea", path, token, init);
const all = (path: string, token: string) => allPages<any>("gitea", path, token, 50);

const login = (user: any): string => user?.login ?? "ghost";
const FAILED_STATES = [...FAILED_CONCLUSIONS, "error"];
/** Gitea marks a draft by the start of its title. */
const WIP = /^\s*(\[WIP\]|WIP:)\s*/i;

const comment = (c: any, kind: string): Comment => ({
  author: login(c.user), body: c.body ?? "", date: c.submitted_at ?? c.created_at, kind,
});
const summary = (i: any): IssueSummary => ({
  number: i.number, title: i.title, author: login(i.user), state: i.state, updated: i.updated_at,
  labels: (i.labels ?? []).map((l: any) => l.name),
});
const pullSummary = (p: any): PullSummary => ({
  number: p.number, title: p.title, author: login(p.user), draft: Boolean(p.draft) || WIP.test(p.title),
  updated: p.updated_at, state: p.merged ? "merged" : p.state, branch: p.head.ref, base: p.base.ref,
});

const branchPulls = async (token: string, repository: string, branch: string) =>
  ((await request(`/repos/${repository}/pulls?state=all&sort=recentupdate&limit=50`, token)) as any[])
    // The head of a pull request from a fork has the same branch name.
    .filter((p) => p.head.ref === branch && p.head.repo?.full_name === repository)
    .sort((a, b) => b.number - a.number);

const branchHead = async (token: string, repository: string, branch: string): Promise<string | null> =>
  (await optional(request(`/repos/${repository}/branches/${encodeRef(branch)}`, token)))?.commit.id ?? null;

/** Jobs of the Actions runs on one commit. Empty where Actions is off. */
async function jobs(token: string, repository: string, sha: string): Promise<any[]> {
  const found = await optional(request(`/repos/${repository}/actions/runs?head_sha=${sha}&limit=20`, token));
  const lists = await Promise.all(((found?.workflow_runs ?? []) as any[]).map(async (run) =>
    ((await request(`/repos/${repository}/actions/runs/${run.id}/jobs?limit=50`, token)).jobs as any[])
      .map((job) => ({ ...job, runId: run.id as number }))));
  return lists.flat();
}

const jobLog = async (token: string, repository: string, job: number): Promise<string> =>
  ((await optional(request(`/repos/${repository}/actions/jobs/${job}/logs`, token, { text: true }))) ?? "").slice(-6_000);

export function giteaApp(supply: () => Promise<string>): ForgeApp {
  return {
    async listRepositories(token) {
      return (await all("/user/repos", token))
        .filter((r) => r.permissions?.push && !r.archived)
        .map((r) => ({
          id: r.id as number, installationId: 0, fullName: r.full_name as string, defaultBranch: r.default_branch as string,
          private: Boolean(r.private), pushedAt: r.empty ? null : (r.updated_at as string),
        }))
        .sort((a, b) => (b.pushedAt ?? "").localeCompare(a.pushedAt ?? "") || a.fullName.localeCompare(b.fullName));
    },
    // Gitea has no tokens for one repository: git uses the user's, which never enters a sandbox.
    createCloneToken: () => supply(),
    createPushToken: () => supply(),
    createIssueToken: () => supply(),
    revokeToken: async () => {},

    async listBranches(token, repository) {
      return (await all(`/repos/${repository}/branches`, token)).map((b) => b.name as string);
    },
    branchHead,
    async deleteBranch(token, repository, branch) {
      await request(`/repos/${repository}/branches/${encodeRef(branch)}`, token, { method: "DELETE" });
    },
    async findPullRequest(token, repository, branch): Promise<PullRequest | null> {
      const [pull] = await branchPulls(token, repository, branch);
      return pull ? {
        url: pull.html_url, number: pull.number, state: pull.merged ? "merged" : pull.state,
        draft: pullSummary(pull).draft, sha: pull.head.sha,
      } : null;
    },
    async createPullRequest(token, repository, pull) {
      const created = await request(`/repos/${repository}/pulls`, token, { method: "POST", body: pull });
      return created.html_url;
    },

    async listOwners(token) {
      const [user, organizations] = await Promise.all([request("/user", token), all("/user/orgs", token)]);
      const url = requireForge("gitea").url;
      return [user.login, ...organizations.map((o) => o.username ?? o.name)].map((name: string, index) => ({
        installationId: 0, login: name, organization: index > 0, canCreate: true, settingsUrl: url,
      }));
    },
    async createRepository(token, owner, repository) {
      const path = owner.organization ? `/orgs/${owner.login}/repos` : "/user/repos";
      const created = await request(path, token, { method: "POST", body: { ...repository, auto_init: true } });
      return { id: created.id, fullName: created.full_name };
    },

    async failedChecks(_, __, repository, sha) {
      const token = await supply();
      const failed = (await jobs(token, repository, sha))
        .filter((job) => FAILED_STATES.includes(job.conclusion)).slice(0, 3);
      return Promise.all(failed.map(async (job) => ({ name: job.name as string, log: await jobLog(token, repository, job.id) })));
    },

    // There is no app to mention. People write @plenum, and Plenum answers as the connected user.
    appSlug: async () => "plenum",
    async getPull(token, repository, number) {
      const { head } = await request(`/repos/${repository}/pulls/${number}`, token);
      return { branch: head.ref, fork: head.repo?.full_name !== repository };
    },
    async canWrite(token, repository, user) {
      const found = await optional(request(`/repos/${repository}/collaborators/${encodeURIComponent(user)}/permission`, token));
      return ["owner", "admin", "write"].includes(found?.permission);
    },
    async getIssue(token, repository, number) {
      const base = `/repos/${repository}`;
      const issue = await request(`${base}/issues/${number}`, token);
      const comments: any[] = await request(`${base}/issues/${number}/comments`, token);
      return {
        number, title: issue.title, body: issue.body ?? "", isPull: Boolean(issue.pull_request),
        comments: comments.slice(-MAX_COMMENTS).map((c) => ({ author: login(c.user), body: c.body ?? "" })),
      };
    },
    async listIssues(token, repository) {
      const found: any[] = await request(`/repos/${repository}/issues?state=open&limit=50`, token);
      return found.map((i) => ({ number: i.number, title: i.title, isPull: Boolean(i.pull_request) }));
    },
    async createComment(token, repository, number, body) {
      await request(`/repos/${repository}/issues/${number}/comments`, token, { method: "POST", body: { body } });
    },

    async createHook(repository, url, secret) {
      const token = await supply();
      const path = `/repos/${repository}/hooks`;
      if ((await all(path, token)).some((hook) => hook.config?.url === url)) return;
      await request(path, token, {
        method: "POST",
        body: {
          type: "gitea", active: true,
          events: ["status", "workflow_run", "issue_comment", "pull_request_comment", "pull_request_review"],
          config: { url, secret, content_type: "json" },
        },
      });
    },
  };
}

const repo = (hub: Hub, path: string, init?: Request) => request(`/repos/${hub.repository}${path}`, hub.token, init);

async function listChecks(hub: Hub, ref: string): Promise<Check[]> {
  const sha = /^[0-9a-f]{40}$/.test(ref) ? ref : await branchHead(hub.token, hub.repository, ref);
  if (!sha) return [];
  const [combined, runs] = await Promise.all([repo(hub, `/commits/${sha}/status`), jobs(hub.token, hub.repository, sha)]);
  const web = requireForge("gitea").url;
  return [
    ...runs.map((job): Check => ({
      name: job.name,
      state: job.status !== "completed" ? "running" : FAILED_STATES.includes(job.conclusion) ? "failed" : "passed",
      url: job.html_url ?? null, job: job.id, run: job.runId,
    })),
    ...((combined?.statuses ?? []) as any[])
      // Actions reports its jobs here too.
      .filter((s) => !(runs.length && String(s.target_url).includes("/actions/runs/")))
      .map((s): Check => {
        const state: CheckState = s.status === "pending" ? "running" : FAILED_STATES.includes(s.status) ? "failed" : "passed";
        const url = s.target_url ? new URL(s.target_url, `${web}/`).href : null;
        return { name: s.context, state, url, job: null, run: null };
      }),
  ];
}

/** The unified diff cut into one patch per file, without git's headers. */
export function patches(diff: string) {
  const found = new Map<string, string>();
  for (const part of diff.split(/^diff --git /m).slice(1)) {
    const name = part.match(/^\+\+\+ b\/(.*)$/m)?.[1] ?? part.match(/ b\/(.*)$/m)?.[1];
    const at = part.indexOf("\n@@");
    if (name) found.set(name.trimEnd(), at < 0 ? "" : part.slice(at + 1));
  }
  return found;
}

export const giteaHub: HubApi = {
  async listPulls(hub, state) {
    return ((await repo(hub, `/pulls?state=${state}&sort=recentupdate&limit=50`)) as any[]).map(pullSummary);
  },
  listChecks,
  checkLog: (hub, job) => jobLog(hub.token, hub.repository, job),
  async rerunFailed(hub, run) {
    await repo(hub, `/actions/runs/${run}/rerun-failed-jobs`, { method: "POST" });
  },
  canRerun: async () => true,
  async changesRequested(hub, branch) {
    const pull = (await branchPulls(hub.token, hub.repository, branch)).find((p) => p.state === "open");
    if (!pull) return false;
    const verdicts = new Map<string, string>();
    for (const review of (await repo(hub, `/pulls/${pull.number}/reviews`)) as any[]) {
      if (["APPROVED", "REQUEST_CHANGES"].includes(review.state)) verdicts.set(login(review.user), review.state);
    }
    return [...verdicts.values()].includes("REQUEST_CHANGES");
  },
  async getPull(hub, number, viewer): Promise<Pull> {
    const [pull, files, diff, comments, reviews, repository] = await Promise.all([
      repo(hub, `/pulls/${number}`),
      repo(hub, `/pulls/${number}/files?limit=100`),
      repo(hub, `/pulls/${number}.diff`, { text: true }),
      repo(hub, `/issues/${number}/comments`),
      repo(hub, `/pulls/${number}/reviews`),
      repo(hub, ""),
    ]);
    const patch = patches(diff ?? "");
    const lines = await Promise.all((reviews as any[]).filter((r) => r.comments_count > 0)
      .map((r) => repo(hub, `/pulls/${number}/reviews/${r.id}/comments`)));
    const allowed = { merge: "allow_merge_commits", squash: "allow_squash_merge", rebase: "allow_rebase" } as const;
    return {
      ...pullSummary(pull),
      body: pull.body ?? "",
      url: pull.html_url,
      sha: pull.head.sha,
      mergeable: pull.mergeable ?? null,
      blocked: false,
      mine: login(pull.user).toLowerCase() === viewer.toLowerCase(),
      methods: (["merge", "squash", "rebase"] as const).filter((method) => repository[allowed[method]] !== false),
      files: (files as any[]).map((f) => ({
        path: f.filename, status: f.status === "changed" ? "modified" : f.status,
        additions: f.additions, deletions: f.deletions, patch: patch.get(f.filename) ?? "",
      })),
      comments: [
        ...(comments as any[]).map((c) => comment(c, "")),
        ...(reviews as any[]).filter((r) => r.body || ["APPROVED", "REQUEST_CHANGES"].includes(r.state))
          .map((r) => comment(r, r.state === "REQUEST_CHANGES" ? "changes requested" : String(r.state).toLowerCase())),
        ...lines.flat().map((c: any) => comment(c, `on ${c.path}`)),
      ].sort((a, b) => String(a.date).localeCompare(String(b.date))),
      checks: await listChecks(hub, pull.head.sha),
    };
  },
  async mergePull(hub, number, sha, method) {
    await repo(hub, `/pulls/${number}/merge`, { method: "POST", body: { Do: method, head_commit_id: sha } });
  },
  async reviewPull(hub, number, event, body) {
    // Gitea's word for an approval differs from GitHub's.
    await repo(hub, `/pulls/${number}/reviews`, { method: "POST", body: { event: event === "APPROVE" ? "APPROVED" : event, body } });
  },
  async setDraft(hub, number, draft) {
    const { title } = await repo(hub, `/pulls/${number}`);
    const plain = String(title).replace(WIP, "");
    await repo(hub, `/pulls/${number}`, { method: "PATCH", body: { title: draft ? `WIP: ${plain}` : plain } });
  },
  async addComment(hub, number, body) {
    await repo(hub, `/issues/${number}/comments`, { method: "POST", body: { body } });
  },
  async editItem(hub, number, changes) {
    const { labels, ...rest } = changes;
    if (labels) {
      const known: any[] = await repo(hub, "/labels?limit=50");
      const ids = known.filter((l) => labels.includes(l.name)).map((l) => l.id);
      await repo(hub, `/issues/${number}/labels`, { method: "PUT", body: { labels: ids } });
    }
    if (Object.keys(rest).length) await repo(hub, `/issues/${number}`, { method: "PATCH", body: rest });
  },
  async listIssues(hub, state, query) {
    const search = query ? `&q=${encodeURIComponent(query)}` : "";
    return ((await repo(hub, `/issues?state=${state}&type=issues&limit=50${search}`)) as any[]).map(summary);
  },
  async getIssue(hub, number) {
    const [issue, comments, labels, people] = await Promise.all([
      repo(hub, `/issues/${number}`),
      repo(hub, `/issues/${number}/comments`),
      repo(hub, "/labels?limit=50"),
      repo(hub, "/assignees"),
    ]);
    return {
      ...summary(issue),
      body: issue.body ?? "",
      url: issue.html_url,
      assignees: (issue.assignees ?? []).map(login),
      comments: (comments as any[]).map((c) => comment(c, "")),
      allLabels: (labels as any[]).map((l) => l.name),
      allAssignees: (people as any[]).map(login),
    };
  },
  async createIssue(hub, title, body) {
    return (await repo(hub, "/issues", { method: "POST", body: { title, body } })).number;
  },
  async listBranches(hub) {
    const [repository, branches, closed] = await Promise.all([
      repo(hub, ""),
      all(`/repos/${hub.repository}/branches`, hub.token),
      repo(hub, "/pulls?state=closed&sort=recentupdate&limit=50"),
    ]);
    const merged = new Set((closed as any[]).filter((p) => p.merged).map((p) => `${p.head.ref}\n${p.head.sha}`));
    return branches.map((b) => ({
      name: b.name as string,
      isDefault: b.name === repository.default_branch,
      protected: Boolean(b.protected),
      merged: merged.has(`${b.name}\n${b.commit.id}`),
    }));
  },
  async deleteMergedBranch(hub, name) {
    const branch = (await giteaHub.listBranches(hub)).find((b: { name: string }) => b.name === name);
    if (!branch?.merged || branch.isDefault || branch.protected) {
      throw new GitHubRequestError(`${name} is not a merged branch, so it was not deleted.`);
    }
    await repo(hub, `/branches/${encodeRef(name)}`, { method: "DELETE" });
  },
};
