/** GitLab's REST API (hosted or self-managed) behind the same interfaces as GitHub's. */
import { GitHubRequestError, MAX_COMMENTS, type PullRequest } from "@/lib/github-app";
import type { Hub } from "@/lib/github-hub";
import type { Check, CheckState, Comment, IssueSummary, Pull, PullSummary } from "@/lib/ui/hub";

import { allPages, forgeRequest, optional, type Request } from "./http";
import type { ForgeApp, HubApi } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any -- The forge's answers are read field by field. */
const request = (path: string, token: string, init?: Request): Promise<any> => forgeRequest("gitlab", path, token, init);
const all = (path: string, token: string) => allPages<any>("gitlab", path, token, 100);
/** A project is addressed by its full path, groups and subgroups included. */
const project = (repository: string) => `/projects/${encodeURIComponent(repository)}`;
const branchPath = (repository: string, branch: string) =>
  `${project(repository)}/repository/branches/${encodeURIComponent(branch)}`;

const DEVELOPER = 30;
const login = (user: any): string => user?.username ?? "ghost";
/** GitLab marks a draft by the start of its title. */
const DRAFT = /^\s*(\[Draft\]|\(Draft\)|Draft:)\s*/i;

const state = (value: string) => (value === "opened" || value === "locked" ? "open" : value) as "open" | "closed" | "merged";
const comment = (note: any, kind: string): Comment => ({
  author: login(note.author), body: note.body ?? "", date: note.created_at, kind,
});
const summary = (i: any): IssueSummary => ({
  number: i.iid, title: i.title, author: login(i.author), state: state(i.state), updated: i.updated_at,
  labels: i.labels ?? [],
});
const pullSummary = (p: any): PullSummary => ({
  number: p.iid, title: p.title, author: login(p.author), draft: Boolean(p.draft), updated: p.updated_at,
  state: state(p.state), branch: p.source_branch, base: p.target_branch,
});

const branchPulls = async (token: string, repository: string, branch: string): Promise<any[]> =>
  ((await request(
    `${project(repository)}/merge_requests?source_branch=${encodeURIComponent(branch)}&order_by=created_at&sort=desc`, token,
  )) as any[])
    // A merge request from a fork can have the same branch name.
    .filter((p) => p.source_project_id === p.target_project_id);

const branchHead = async (token: string, repository: string, branch: string): Promise<string | null> =>
  (await optional(request(branchPath(repository, branch), token)))?.commit.id ?? null;

/** Pipeline jobs and statuses reported by other services. */
const statuses = async (token: string, repository: string, sha: string): Promise<any[]> =>
  (await optional(request(`${project(repository)}/repository/commits/${sha}/statuses?per_page=100`, token))) ?? [];

const jobLog = async (token: string, repository: string, job: number): Promise<string> =>
  ((await optional(request(`${project(repository)}/jobs/${job}/trace`, token, { text: true }))) ?? "").slice(-6_000);

const isJob = (status: any) => String(status.target_url).endsWith(`/jobs/${status.id}`);
const failed = (status: any) => status.status === "failed" && !status.allow_failure;

async function notes(token: string, repository: string, number: number, isPull: boolean) {
  const kind = isPull ? "merge_requests" : "issues";
  const found: any[] = await request(`${project(repository)}/${kind}/${number}/notes?sort=desc&per_page=100`, token);
  // Oldest first, without GitLab's own "changed the title" entries.
  return found.filter((note) => !note.system).reverse();
}

async function addNote(token: string, repository: string, number: number, body: string, isPull: boolean) {
  const kind = isPull ? "merge_requests" : "issues";
  await request(`${project(repository)}/${kind}/${number}/notes`, token, { method: "POST", body: { body } });
}

export function gitlabApp(supply: () => Promise<string>): ForgeApp {
  return {
    async listRepositories(token) {
      const found = await all(
        `/projects?membership=true&min_access_level=${DEVELOPER}&archived=false&order_by=last_activity_at&simple=true`, token,
      );
      return found.map((p) => ({
        id: p.id as number, installationId: 0, fullName: p.path_with_namespace as string,
        defaultBranch: (p.default_branch ?? "main") as string, private: p.visibility !== "public",
        pushedAt: p.default_branch ? (p.last_activity_at as string) : null,
      }));
    },
    // Git uses the user's token, which never enters a sandbox.
    createCloneToken: () => supply(),
    createPushToken: () => supply(),
    createIssueToken: () => supply(),
    revokeToken: async () => {},

    async listBranches(token, repository) {
      return (await all(`${project(repository)}/repository/branches`, token)).map((b) => b.name as string);
    },
    branchHead,
    async deleteBranch(token, repository, branch) {
      // GitLab may have removed it itself when it merged.
      await optional(request(branchPath(repository, branch), token, { method: "DELETE" }));
    },
    async findPullRequest(token, repository, branch): Promise<PullRequest | null> {
      const [pull] = await branchPulls(token, repository, branch);
      return pull ? {
        url: pull.web_url, number: pull.iid, state: state(pull.state), draft: Boolean(pull.draft), sha: pull.sha,
      } : null;
    },
    async createPullRequest(token, repository, { head, base, title, body }) {
      const created = await request(`${project(repository)}/merge_requests`, token, {
        method: "POST", body: { source_branch: head, target_branch: base, title, description: body },
      });
      return created.web_url;
    },

    async listOwners(token) {
      const [user, groups] = await Promise.all([
        request("/user", token), all(`/groups?min_access_level=${DEVELOPER}`, token),
      ]);
      return [
        { installationId: 0, login: user.username as string, organization: false, canCreate: true, settingsUrl: user.web_url as string },
        ...groups.map((g) => ({
          installationId: g.id as number, login: g.full_path as string, organization: true, canCreate: true,
          settingsUrl: g.web_url as string,
        })),
      ];
    },
    async createRepository(token, owner, repository) {
      const created = await request("/projects", token, {
        method: "POST",
        body: {
          name: repository.name, path: repository.name, description: repository.description,
          visibility: repository.private ? "private" : "public", initialize_with_readme: true,
          ...(owner.organization && { namespace_id: owner.installationId }),
        },
      });
      return { id: created.id, fullName: created.path_with_namespace };
    },

    async failedChecks(_, __, repository, sha) {
      const token = await supply();
      const found = (await statuses(token, repository, sha)).filter(failed).slice(0, 3);
      return Promise.all(found.map(async (s) => ({
        name: s.name as string,
        log: (isJob(s) ? await jobLog(token, repository, s.id) : "") || (s.description ?? ""),
      })));
    },

    // There is no app to mention. People write @plenum, and Plenum answers as the connected user.
    appSlug: async () => "plenum",
    async getPull(token, repository, number) {
      const pull = await request(`${project(repository)}/merge_requests/${number}`, token);
      return { branch: pull.source_branch, fork: pull.source_project_id !== pull.target_project_id };
    },
    async canWrite(token, repository, user) {
      const found: any[] = await request(`${project(repository)}/members/all?query=${encodeURIComponent(user)}`, token);
      return found.some((m) => m.username === user && m.access_level >= DEVELOPER);
    },
    async getIssue(token, repository, number, isPull = false) {
      const kind = isPull ? "merge_requests" : "issues";
      const [issue, found] = await Promise.all([
        request(`${project(repository)}/${kind}/${number}`, token),
        notes(token, repository, number, isPull),
      ]);
      return {
        number, title: issue.title, body: issue.description ?? "", isPull,
        comments: found.slice(-MAX_COMMENTS).map((n) => ({ author: login(n.author), body: n.body ?? "" })),
      };
    },
    // Issues only: a merge request's number would be taken for an issue's.
    async listIssues(token, repository) {
      const found: any[] = await request(`${project(repository)}/issues?state=opened&order_by=updated_at&per_page=100`, token);
      return found.map((i) => ({ number: i.iid, title: i.title, isPull: false }));
    },
    async createComment(token, repository, number, body, _, isPull = false) {
      await addNote(token, repository, number, body, isPull);
    },

    async createHook(repository, url, secret) {
      const token = await supply();
      const path = `${project(repository)}/hooks`;
      if ((await all(path, token)).some((hook) => hook.url === url)) return;
      await request(path, token, {
        method: "POST",
        body: { url, token: secret, pipeline_events: true, note_events: true, push_events: false },
      });
    },
  };
}

async function listChecks(hub: Hub, ref: string): Promise<Check[]> {
  const sha = /^[0-9a-f]{40}$/.test(ref) ? ref : await branchHead(hub.token, hub.repository, ref);
  if (!sha) return [];
  return (await statuses(hub.token, hub.repository, sha)).map((s): Check => {
    const result: CheckState = failed(s) ? "failed"
      : ["created", "pending", "running", "preparing", "waiting_for_resource", "scheduled"].includes(s.status) ? "running"
      : "passed";
    return {
      name: s.name, state: result, url: s.target_url ?? null,
      job: isJob(s) ? s.id : null, run: s.pipeline_id ?? null,
    };
  });
}

const call = (hub: Hub, path: string, init?: Request) => request(`${project(hub.repository)}${path}`, hub.token, init);
const kindOf = (isPull?: boolean) => (isPull ? "merge_requests" : "issues");

export const gitlabHub: HubApi = {
  async listPulls(hub, wanted) {
    const query = wanted === "open" ? "state=opened&" : "";
    const found: any[] = await call(hub, `/merge_requests?${query}order_by=updated_at&per_page=50`);
    return found.map(pullSummary).filter((p) => (wanted === "open") === (p.state === "open"));
  },
  listChecks,
  checkLog: (hub, job) => jobLog(hub.token, hub.repository, job),
  async rerunFailed(hub, run) {
    await call(hub, `/pipelines/${run}/retry`, { method: "POST" });
  },
  canRerun: async () => true,
  async changesRequested(hub, branch) {
    const pull = (await branchPulls(hub.token, hub.repository, branch)).find((p) => p.state === "opened");
    return pull?.detailed_merge_status === "requested_changes";
  },
  async getPull(hub, number, viewer): Promise<Pull> {
    const [pull, diffs, found, repository] = await Promise.all([
      call(hub, `/merge_requests/${number}`),
      call(hub, `/merge_requests/${number}/diffs?per_page=100`),
      notes(hub.token, hub.repository, number, true),
      call(hub, ""),
    ]);
    const files = (diffs as any[]).map((d) => {
      const lines = String(d.diff).split("\n");
      return {
        path: d.new_path as string,
        status: d.new_file ? "added" : d.deleted_file ? "removed" : d.renamed_file ? "renamed" : "modified",
        additions: lines.filter((l) => l.startsWith("+")).length,
        deletions: lines.filter((l) => l.startsWith("-")).length,
        patch: d.diff as string,
      };
    });
    const merge = repository.squash_option === "always" ? [] : ["merge" as const];
    const squash = repository.squash_option === "never" ? [] : ["squash" as const];
    return {
      ...pullSummary(pull),
      body: pull.description ?? "",
      url: pull.web_url,
      sha: pull.sha,
      mergeable: ["unchecked", "checking", "preparing"].includes(pull.detailed_merge_status) ? null : !pull.has_conflicts,
      blocked: !pull.has_conflicts && !["mergeable", "unchecked", "checking", "preparing"].includes(pull.detailed_merge_status),
      mine: login(pull.author).toLowerCase() === viewer.toLowerCase(),
      methods: [...merge, ...squash],
      files,
      comments: found.map((n) => comment(n, n.position?.new_path ? `on ${n.position.new_path}` : "")),
      checks: await listChecks(hub, pull.sha),
    };
  },
  async mergePull(hub, number, sha, method) {
    await call(hub, `/merge_requests/${number}/merge`, { method: "PUT", body: { sha, squash: method === "squash" } });
  },
  async reviewPull(hub, number, event, body) {
    if (event === "APPROVE") await call(hub, `/merge_requests/${number}/approve`, { method: "POST" });
    // GitLab's API cannot request changes, so the review is a comment that says so.
    const text = event === "REQUEST_CHANGES" ? `**Changes requested**\n\n${body}` : body;
    if (text) await addNote(hub.token, hub.repository, number, text, true);
  },
  async setDraft(hub, number, draft) {
    const { title } = await call(hub, `/merge_requests/${number}`);
    const plain = String(title).replace(DRAFT, "");
    await call(hub, `/merge_requests/${number}`, { method: "PUT", body: { title: draft ? `Draft: ${plain}` : plain } });
  },
  async addComment(hub, number, body, isPull) {
    await addNote(hub.token, hub.repository, number, body, Boolean(isPull));
  },
  async editItem(hub, number, changes, isPull) {
    const { title, body, state: next, labels, assignees } = changes;
    let ids: number[] | undefined;
    if (assignees) {
      const members = await all(`${project(hub.repository)}/members/all`, hub.token);
      ids = members.filter((m) => assignees.includes(m.username)).map((m) => m.id);
    }
    await call(hub, `/${kindOf(isPull)}/${number}`, {
      method: "PUT",
      body: {
        title, description: body, labels: labels?.join(","), assignee_ids: ids,
        state_event: next && (next === "closed" ? "close" : "reopen"),
      },
    });
  },
  async listIssues(hub, wanted, query) {
    const search = query ? `&search=${encodeURIComponent(query)}` : "";
    const found: any[] = await call(
      hub, `/issues?state=${wanted === "open" ? "opened" : "closed"}&order_by=updated_at&per_page=100${search}`,
    );
    return found.map(summary);
  },
  async getIssue(hub, number) {
    const [issue, found, labels, people] = await Promise.all([
      call(hub, `/issues/${number}`),
      notes(hub.token, hub.repository, number, false),
      call(hub, "/labels?per_page=100"),
      call(hub, "/members/all?per_page=100"),
    ]);
    return {
      ...summary(issue),
      body: issue.description ?? "",
      url: issue.web_url,
      assignees: (issue.assignees ?? []).map(login),
      comments: found.map((n) => comment(n, "")),
      allLabels: (labels as any[]).map((l) => l.name),
      allAssignees: (people as any[]).map(login),
    };
  },
  async createIssue(hub, title, body) {
    return (await call(hub, "/issues", { method: "POST", body: { title, description: body } })).iid;
  },
  async listBranches(hub) {
    const [branches, closed] = await Promise.all([
      all(`${project(hub.repository)}/repository/branches`, hub.token),
      call(hub, "/merge_requests?state=merged&order_by=updated_at&per_page=100"),
    ]);
    const merged = new Set((closed as any[]).map((p) => `${p.source_branch}\n${p.sha}`));
    return branches.map((b) => ({
      name: b.name as string,
      isDefault: Boolean(b.default),
      protected: Boolean(b.protected),
      merged: merged.has(`${b.name}\n${b.commit.id}`),
    }));
  },
  async deleteMergedBranch(hub, name) {
    const branch = (await gitlabHub.listBranches(hub)).find((b: { name: string }) => b.name === name);
    if (!branch?.merged || branch.isDefault || branch.protected) {
      throw new GitHubRequestError(`${name} is not a merged branch, so it was not deleted.`);
    }
    await optional(call(hub, `/repository/branches/${encodeURIComponent(name)}`, { method: "DELETE" }));
  },
};
