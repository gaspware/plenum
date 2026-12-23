/** Pull requests, issues, checks and branches of one repository, as the signed-in user. */
import { api, encodeRef, FAILED_CONCLUSIONS, GitHubRequestError, jobLog } from "@/lib/github-app";
import type { Check, CheckState, Comment, Issue, IssueSummary, Pull, PullSummary } from "@/lib/ui/hub";

/** The token and repository every call here works with. */
export type Hub = { token: string; repository: string };

const call = (hub: Hub, path: string, method?: string, body?: object) =>
  api(`/repos/${hub.repository}${path}`, hub.token, { method, body });

/* eslint-disable @typescript-eslint/no-explicit-any -- GitHub's answers are read field by field. */
const login = (user: any): string => user?.login ?? "ghost";

const comment = (c: any, kind: string): Comment => ({
  author: login(c.user), body: c.body ?? "", date: c.submitted_at ?? c.created_at, kind,
});

const summary = (i: any): IssueSummary => ({
  number: i.number, title: i.title, author: login(i.user), state: i.state, updated: i.updated_at,
  labels: (i.labels ?? []).map((l: any) => l.name),
});

const pullSummary = (p: any): PullSummary => ({
  number: p.number, title: p.title, author: login(p.user), draft: Boolean(p.draft), updated: p.updated_at,
  state: p.merged_at ? "merged" : p.state, branch: p.head.ref, base: p.base.ref,
});

export async function listPulls(hub: Hub, state: string): Promise<PullSummary[]> {
  const found = await call(hub, `/pulls?state=${state}&sort=updated&direction=desc&per_page=50`);
  return found.map(pullSummary);
}

/** Check runs and the older commit statuses of one commit. */
export async function listChecks(hub: Hub, ref: string): Promise<Check[]> {
  const path = `/commits/${encodeRef(ref)}`;
  const [runs, combined] = await Promise.all([
    call(hub, `${path}/check-runs?per_page=100`),
    call(hub, `${path}/status?per_page=100`),
  ]);
  const state = (status: string, conclusion: string | null): CheckState =>
    status !== "completed" ? "running" : FAILED_CONCLUSIONS.includes(conclusion ?? "") ? "failed" : "passed";
  return [
    ...runs.check_runs.map((run: any): Check => ({
      name: run.name,
      state: state(run.status, run.conclusion),
      url: run.html_url ?? null,
      job: run.app?.slug === "github-actions" ? run.id : null,
      run: Number(run.details_url?.match(/\/actions\/runs\/(\d+)/)?.[1]) || null,
    })),
    ...combined.statuses.map((status: any): Check => ({
      name: status.context,
      state: status.state === "pending" ? "running" : status.state === "success" ? "passed" : "failed",
      url: status.target_url ?? null,
      job: null,
      run: null,
    })),
  ];
}

export const checkLog = (hub: Hub, job: number) => jobLog(hub.repository, job, hub.token);

export async function rerunFailed(hub: Hub, run: number) {
  await call(hub, `/actions/runs/${run}/rerun-failed-jobs`, "POST");
}

/** Whether the app's installation on this repository's owner may re-run workflows. */
export async function canRerun(hub: Hub) {
  const owner = hub.repository.split("/")[0].toLowerCase();
  const { installations } = await api("/user/installations?per_page=100", hub.token);
  return installations.some((i: any) => i.account.login.toLowerCase() === owner && i.permissions.actions === "write");
}

/** Whether a reviewer of the branch's open pull request is asking for changes. */
export async function changesRequested(hub: Hub, branch: string) {
  const owner = hub.repository.split("/")[0];
  const [pull] = await call(hub, `/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`);
  if (!pull) return false;
  // Each reviewer's latest verdict counts.
  const verdicts = new Map<string, string>();
  for (const review of await call(hub, `/pulls/${pull.number}/reviews?per_page=100`)) {
    if (review.state !== "COMMENTED") verdicts.set(login(review.user), review.state);
  }
  return [...verdicts.values()].includes("CHANGES_REQUESTED");
}

export async function getPull(hub: Hub, number: number, viewer: string): Promise<Pull> {
  const [pull, files, comments, reviews, lines, repository] = await Promise.all([
    call(hub, `/pulls/${number}`),
    call(hub, `/pulls/${number}/files?per_page=100`),
    call(hub, `/issues/${number}/comments?per_page=100`),
    call(hub, `/pulls/${number}/reviews?per_page=100`),
    call(hub, `/pulls/${number}/comments?per_page=100`),
    call(hub, ""),
  ]);
  const methods = (["merge", "squash", "rebase"] as const).filter((method) =>
    repository[{ merge: "allow_merge_commit", squash: "allow_squash_merge", rebase: "allow_rebase_merge" }[method]] !== false);
  return {
    ...pullSummary(pull),
    body: pull.body ?? "",
    url: pull.html_url,
    sha: pull.head.sha,
    mergeable: pull.mergeable,
    blocked: pull.mergeable_state === "blocked",
    mine: login(pull.user).toLowerCase() === viewer.toLowerCase(),
    methods,
    files: files.map((f: any) => ({
      path: f.filename, status: f.status, additions: f.additions, deletions: f.deletions, patch: f.patch ?? "",
    })),
    comments: [
      ...comments.map((c: any) => comment(c, "")),
      ...reviews.filter((r: any) => r.body || r.state !== "COMMENTED")
        .map((r: any) => comment(r, String(r.state).toLowerCase().replaceAll("_", " "))),
      ...lines.map((c: any) => comment(c, `on ${c.path}`)),
    ].sort((a, b) => String(a.date).localeCompare(String(b.date))),
    checks: await listChecks(hub, pull.head.sha),
  };
}

export async function mergePull(hub: Hub, number: number, sha: string, method: string) {
  // `sha` stops a merge of commits that arrived after the page was loaded.
  await call(hub, `/pulls/${number}/merge`, "PUT", { sha, merge_method: method });
}

export async function reviewPull(hub: Hub, number: number, event: string, body: string) {
  await call(hub, `/pulls/${number}/reviews`, "POST", { event, body });
}

/** REST cannot change a draft, so this goes through GraphQL. */
export async function setDraft(hub: Hub, number: number, draft: boolean) {
  const { node_id: id } = await call(hub, `/pulls/${number}`);
  const mutation = draft ? "convertPullRequestToDraft" : "markPullRequestReadyForReview";
  const result = await api("/graphql", hub.token, {
    method: "POST",
    body: {
      query: `mutation($id: ID!) { ${mutation}(input: { pullRequestId: $id }) { clientMutationId } }`,
      variables: { id },
    },
  });
  if (result.errors?.length) throw new GitHubRequestError(result.errors[0].message);
}

/** Issues and pull requests share these: comments, title, text, state, labels and assignees. */
export async function addComment(hub: Hub, number: number, body: string) {
  await call(hub, `/issues/${number}/comments`, "POST", { body });
}

export async function editItem(
  hub: Hub, number: number,
  changes: { title?: string; body?: string; state?: "open" | "closed"; labels?: string[]; assignees?: string[] },
) {
  await call(hub, `/issues/${number}`, "PATCH", changes);
}

export async function listIssues(hub: Hub, state: "open" | "closed", query: string): Promise<IssueSummary[]> {
  if (query) {
    const terms = encodeURIComponent(`${query} repo:${hub.repository} is:issue is:${state}`);
    return (await api(`/search/issues?q=${terms}&per_page=50`, hub.token)).items.map(summary);
  }
  const found = await call(hub, `/issues?state=${state}&sort=updated&per_page=100`);
  // GitHub lists pull requests among the issues.
  return found.filter((i: any) => !i.pull_request).map(summary);
}

export async function getIssue(hub: Hub, number: number): Promise<Issue> {
  const [issue, comments, labels, people] = await Promise.all([
    call(hub, `/issues/${number}`),
    call(hub, `/issues/${number}/comments?per_page=100`),
    call(hub, "/labels?per_page=100"),
    call(hub, "/assignees?per_page=100"),
  ]);
  return {
    ...summary(issue),
    body: issue.body ?? "",
    url: issue.html_url,
    assignees: issue.assignees.map(login),
    comments: comments.map((c: any) => comment(c, "")),
    allLabels: labels.map((l: any) => l.name),
    allAssignees: people.map(login),
  };
}

export async function createIssue(hub: Hub, title: string, body: string): Promise<number> {
  return (await call(hub, "/issues", "POST", { title, body })).number;
}

export async function listBranches(hub: Hub) {
  const [repository, branches, closed] = await Promise.all([
    call(hub, ""),
    call(hub, "/branches?per_page=100"),
    call(hub, "/pulls?state=closed&sort=updated&direction=desc&per_page=100"),
  ]);
  // Merged means the branch still points at the commit a merged pull request ended on.
  const merged = new Set(closed.filter((p: any) => p.merged_at).map((p: any) => `${p.head.ref}\n${p.head.sha}`));
  return branches.map((b: any) => ({
    name: b.name as string,
    isDefault: b.name === repository.default_branch,
    protected: Boolean(b.protected),
    merged: merged.has(`${b.name}\n${b.commit.sha}`),
  }));
}

export async function deleteMergedBranch(hub: Hub, name: string) {
  const branch = (await listBranches(hub)).find((b: { name: string }) => b.name === name);
  if (!branch?.merged || branch.isDefault || branch.protected) {
    throw new GitHubRequestError(`${name} is not a merged branch, so it was not deleted.`);
  }
  await call(hub, `/git/refs/heads/${encodeRef(name)}`, "DELETE");
}
