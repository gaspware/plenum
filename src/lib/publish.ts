/** Push, pull request and branch updates. Tokens stay in the app and the git container, never the sandbox. */
import { and, desc, eq, isNotNull } from "drizzle-orm";

import type { Db } from "@/db";
import { agentCommits } from "@/db/schema";
import { deleteUserTokens, getUserToken, ReauthRequiredError } from "@/lib/auth/tokens";
import { asAuthor, changedFiles, ChangesError, DIFF_SCRIPT, GIT, isMerging, onWorkingBranch, run, type Author, type ChangesSandbox } from "@/lib/changes";
import { GitHubAuthError, type GitHubClient } from "@/lib/github";
import { GitHubRequestError, type IssueClient, type PublishClient, type Repository } from "@/lib/github-app";
import { listRepositories } from "@/lib/projects/create";
import { cloneUrl, isOtherForge } from "@/lib/forges/config";
import { withForge } from "@/lib/forges";
import { proofSection } from "@/lib/runs/proof";
import { FETCH_SCRIPT, PUSH_SCRIPT, runGit } from "@/sandbox/clone";
import { msg } from "@/lib/i18n";

export type PublishDeps = {
  db: Db;
  github: GitHubClient;
  app: PublishClient;
  sandbox: ChangesSandbox;
  git?: typeof runGit;
};
type Project = {
  id: string; workspace?: string; userId: string; repository: string; baseBranch: string; workingBranch: string;
  forge?: string;
  /** A further repository's folder; see lib/repositories. */
  extra?: string;
};

const url = (project: Project) => cloneUrl(project.forge, project.repository);

/** Runs a task against the project's repository, after checking the user can still access it. */
async function onGitHub<T>(
  deps: PublishDeps,
  project: Project,
  task: (repository: Repository, userToken: string) => Promise<T>,
) {
  const { db, github, app } = withForge(deps, project.forge, project.userId);
  const forge = isOtherForge(project.forge) ? project.forge : undefined;
  try {
    const repository = (await listRepositories({ db, github, app }, project.userId))
      .find((r) => r.fullName === project.repository);
    if (!repository) throw new ChangesError(msg(`You or Plenum no longer have access to ${project.repository}.`));
    return await task(repository, await getUserToken(db, project.userId, github));
  } catch (error) {
    if (error instanceof GitHubRequestError) throw new ChangesError(error.message);
    if (!(error instanceof GitHubAuthError)) throw error;
    await deleteUserTokens(db, project.userId, forge);
    throw new ReauthRequiredError(forge);
  }
}

/** One git container run with its own installation token, revoked afterwards. */
async function withToken(
  { app, git = runGit }: Pick<PublishDeps, "app" | "git">,
  createToken: Promise<string>,
  command: { projectId: string; script: string; args: string[] },
) {
  const token = await createToken;
  try {
    const result = await git({ ...command, token });
    if (result.exitCode !== 0) throw new ChangesError(result.stderr.toString().trim() || "Git failed");
    return result.stdout.toString().trim();
  } finally {
    await app.revokeToken(token).catch((e: Error) => console.error("Token revoke failed:", e.message));
  }
}

const output = async (deps: PublishDeps, project: Project, ...args: string[]) =>
  (await run(deps.sandbox, project.workspace ?? project.id, [...GIT, ...args])).stdout.toString().trim();

const baseRef = (project: Project) => `refs/remotes/origin/${project.baseBranch}`;

/** Fetches the base branch. Call while holding the working branch. */
async function fetchBase(base: PublishDeps, project: Project, repository: Repository) {
  const deps = withForge(base, project.forge, project.userId);
  const head = await output(deps, project, "rev-parse", "HEAD");
  const commit = await withToken(
    deps,
    deps.app.createCloneToken(repository.installationId, repository.id),
    { projectId: project.workspace ?? project.id, script: FETCH_SCRIPT, args: [url(project), head, project.baseBranch] },
  );
  await output(deps, project, "update-ref", baseRef(project), commit);
}

const MAX_COMMITS = 30;

export type BranchCommit = { sha: string; subject: string; date: string; pushed: boolean };

const succeeds = async (deps: PublishDeps, project: Project, ...args: string[]) =>
  (await deps.sandbox.exec(project.workspace ?? project.id, [...GIT, ...args])).exitCode === 0;

/** Where the work is: in files, in commits, on GitHub. `fetch` false skips asking for a newer base branch. */
export function branchStatus(deps: PublishDeps, project: Project, fetch = true) {
  const { app } = withForge(deps, project.forge, project.userId);
  return onGitHub(deps, project, async (repository, userToken) => {
    const [pullRequest, remote] = await Promise.all([
      app.findPullRequest(userToken, project.repository, project.workingBranch),
      app.branchHead(userToken, project.repository, project.workingBranch),
    ]);
    const local = await onWorkingBranch(deps.sandbox, project, async () => {
      const id = project.workspace ?? project.id;
      if (fetch || !(await succeeds(deps, project, "rev-parse", "--quiet", "--verify", baseRef(project)))) {
        await fetchBase(deps, project, repository);
      }
      const head = await output(deps, project, "rev-parse", "HEAD");
      const count = async (...range: string[]) => Number(await output(deps, project, "rev-list", "--count", ...range));
      const known = remote !== null && (await succeeds(deps, project, "cat-file", "-e", `${remote}^{commit}`));
      const unpushed = new Set(
        (await output(deps, project, "rev-list", "HEAD", "--not", baseRef(project), ...(known ? [remote] : [])))
          .split("\n").filter(Boolean),
      );
      const log = await output(
        deps, project, "log", `-${MAX_COMMITS}`, "--format=%H%x09%cI%x09%s", `${baseRef(project)}..HEAD`,
      );
      const commits: BranchCommit[] = log.split("\n").filter(Boolean).map((line) => {
        const [sha, date, ...subject] = line.split("\t");
        return { sha: sha.slice(0, 7), date, subject: subject.join("\t"), pushed: !unpushed.has(sha) };
      });
      return {
        head,
        ahead: await count(`${baseRef(project)}..HEAD`),
        behind: await count(`HEAD..${baseRef(project)}`),
        unpushed: unpushed.size,
        /** Someone else has pushed to the branch. */
        diverged: remote !== null && remote !== head && (!known || (await count(`HEAD..${remote}`)) > 0),
        files: await changedFiles(deps.sandbox, id),
        merging: await isMerging(deps.sandbox, id),
        commits,
      };
    });
    return {
      ...local,
      baseBranch: project.baseBranch,
      branch: project.workingBranch,
      pushed: remote !== null,
      pullRequest,
    };
  });
}

const TEMPLATE_SCRIPT = `
for file in .github/pull_request_template.md .github/PULL_REQUEST_TEMPLATE.md pull_request_template.md PULL_REQUEST_TEMPLATE.md docs/pull_request_template.md; do
  if [ -f "$file" ]; then head -c 4000 "$file"; break; fi
done
`;

/** What the branch and the checkout hold that the base branch does not, for writing about it. */
export function describeWork(deps: PublishDeps, project: Project) {
  return onWorkingBranch(deps.sandbox, project, async () => {
    const id = project.workspace ?? project.id;
    const sh = async (script: string) => (await run(deps.sandbox, id, ["sh", "-c", script])).stdout.toString().trim();
    const known = await succeeds(deps, project, "rev-parse", "--quiet", "--verify", baseRef(project));
    const committed = known
      ? await output(deps, project, "diff", "--no-ext-diff", "--no-textconv", `${baseRef(project)}...HEAD`)
      : "";
    const commits = known ? await output(deps, project, "log", "-30", "--format=- %s", `${baseRef(project)}..HEAD`) : "";
    const uncommitted = await sh(DIFF_SCRIPT);
    return { diff: [committed, uncommitted].filter(Boolean).join("\n"), commits, template: await sh(TEMPLATE_SCRIPT) };
  });
}

/**
 * After a merge: moves the working branch to the latest base branch, and removes the merged branch on
 * GitHub so that the next push is not refused. Nothing that is not merged is lost.
 */
export function startFresh(deps: PublishDeps, project: Project) {
  const { app } = withForge(deps, project.forge, project.userId);
  return onGitHub(deps, project, async (repository, userToken) => {
    if (project.workingBranch === repository.defaultBranch || project.workingBranch === project.baseBranch) {
      throw new ChangesError(msg(`Plenum does not reset ${project.workingBranch}.`));
    }
    const [pullRequest, remote] = await Promise.all([
      app.findPullRequest(userToken, project.repository, project.workingBranch),
      app.branchHead(userToken, project.repository, project.workingBranch),
    ]);
    if (pullRequest?.state !== "merged") throw new ChangesError(msg("The pull request is not merged."));
    await onWorkingBranch(deps.sandbox, project, async () => {
      if (await output(deps, project, "status", "--porcelain")) {
        throw new ChangesError(msg("Commit or discard your changes first."));
      }
      if ((await output(deps, project, "rev-parse", "HEAD")) !== pullRequest.sha) {
        throw new ChangesError(msg("The branch has commits that were not merged. Push them and open a new pull request."));
      }
      await fetchBase(deps, project, repository);
      await output(deps, project, "reset", "--quiet", "--hard", baseRef(project));
    });
    // Left alone when someone added to it after the merge.
    if (remote === pullRequest.sha) await app.deleteBranch(userToken, project.repository, project.workingBranch);
    if (!project.extra) await deps.db.update(agentCommits).set({ pullRequest: null })
      .where(and(eq(agentCommits.projectId, project.id), eq(agentCommits.branch, project.workingBranch)));
  });
}

/**
 * Merges the latest base branch. Uncommitted changes are set aside and put back, once the user agrees.
 * A merge with conflicts is undone, unless `keepConflicts` asks for the markers, to have them resolved.
 */
export function updateBranch(
  deps: PublishDeps, project: Project, author: Author, confirmed: boolean, keepConflicts = false,
) {
  return onGitHub(deps, project, (repository) =>
    onWorkingBranch(deps.sandbox, project, async () => {
      const dirty = await output(deps, project, "status", "--porcelain");
      if (keepConflicts && dirty) throw new ChangesError(msg("Commit or discard your changes first."));
      if (!confirmed && dirty) {
        throw new ChangesError(msg("There are uncommitted changes. Confirm the update."));
      }
      await fetchBase(deps, project, repository);
      const merge = await deps.sandbox.exec(project.workspace ?? project.id, [
        ...asAuthor(author), ...GIT, "merge", "--quiet", "--no-edit", "--autostash", baseRef(project),
      ]);
      if (merge.exitCode !== 0) {
        const files = (await output(deps, project, "diff", "--name-only", "--diff-filter=U")).split("\n").filter(Boolean);
        if (files.length && keepConflicts) return { conflicts: true, files };
        // Restores the autostash too. Fails harmlessly when the merge never started.
        await deps.sandbox.exec(project.workspace ?? project.id, [...GIT, "merge", "--abort"]);
        const reason = merge.stdout.toString().trim() || merge.stderr.toString().trim();
        const hint = files.length ? `\nIn conflict: ${files.join(", ")}` : "";
        throw new ChangesError(`Could not update from ${project.baseBranch}; nothing changed.\n${reason}${hint}`);
      }
      return { conflicts: (await output(deps, project, "diff", "--name-only", "--diff-filter=U")) !== "" };
    }));
}

/** `attempt` counts the automatic repairs that led to this commit. */
export function pushBranch(deps: PublishDeps, project: Project, attempt = 0) {
  const { app } = withForge(deps, project.forge, project.userId);
  return onGitHub(deps, project, (repository) => {
    if (project.workingBranch === repository.defaultBranch) {
      throw new ChangesError(msg(`Plenum does not push to ${repository.defaultBranch}, the default branch.`));
    }
    return onWorkingBranch(deps.sandbox, project, async () => {
      const head = await output(deps, project, "rev-parse", "HEAD");
      const ahead = await deps.sandbox.exec(project.workspace ?? project.id, [
        ...GIT, "rev-list", "--count", `${baseRef(project)}..HEAD`,
      ]);
      if (ahead.exitCode === 0 && ahead.stdout.toString().trim() === "0") {
        throw new ChangesError(msg("There is nothing to push yet. Commit your changes first."));
      }
      // Recorded first: CI can report before the push returns.
      if (!project.extra) await recordCommit(deps.db, project, head, attempt);
      await withToken(
        { ...deps, app },
        app.createPushToken(repository.installationId, repository.id),
        { projectId: project.workspace ?? project.id, script: PUSH_SCRIPT, args: [url(project), head, project.workingBranch] },
      ).catch((error) => {
        throw error instanceof ChangesError ? new ChangesError(pushProblem(error.message)) : error;
      });
      // The push goes through another repository, so this one is told what the remote now has.
      // Automatic cleanup relies on it to see that the work is saved.
      await output(deps, project, "update-ref", `refs/remotes/origin/${project.workingBranch}`, head);
      return { commit: head.slice(0, 7) };
    });
  });
}

/** Git's refusal in plain words, where Plenum knows the cause. */
function pushProblem(message: string) {
  if (/without `?workflows?`? permission/i.test(message)) {
    return "GitHub refused the push because it changes a file in .github/workflows. " +
      "Plenum has no permission for that, on purpose. Change workflow files on GitHub, or discard that part.";
  }
  if (/non-fast-forward|fetch first|\[rejected\]/i.test(message)) {
    return "The remote has commits on this branch that this task does not have, so nothing was pushed.";
  }
  return message;
}

async function recordCommit(db: Db, project: Project, sha: string, attempt: number) {
  const [known] = await db.select({ pullRequest: agentCommits.pullRequest }).from(agentCommits)
    .where(and(
      eq(agentCommits.projectId, project.id),
      eq(agentCommits.branch, project.workingBranch),
      isNotNull(agentCommits.pullRequest),
    ))
    .orderBy(desc(agentCommits.createdAt)).limit(1);
  await db.insert(agentCommits)
    .values({ projectId: project.id, sha, branch: project.workingBranch, attempt, pullRequest: known?.pullRequest })
    .onConflictDoNothing();
}

export function openPullRequest(deps: PublishDeps, project: Project, title: string, body: string) {
  const { app } = withForge(deps, project.forge, project.userId);
  return onGitHub(deps, project, async (_, userToken) => {
    const proof = project.extra ? "" : await proofSection(deps.db, project);
    const pullRequest = await app.createPullRequest(userToken, project.repository, {
      head: project.workingBranch,
      base: project.baseBranch,
      title,
      body: proof ? `${body}\n\n${proof}`.trim() : body,
    }).catch((error) => {
      if (!(error instanceof GitHubRequestError)) throw error;
      if (/No commits between|head.*invalid|Validation Failed/i.test(error.message)) {
        throw new ChangesError(msg(`GitHub has nothing to compare with ${project.baseBranch}. Commit and push your changes first.`));
      }
      if (/already exists/i.test(error.message)) throw new ChangesError(msg("This branch already has an open pull request."));
      throw error;
    });
    if (!project.extra) await deps.db.update(agentCommits).set({ pullRequest })
      .where(and(eq(agentCommits.projectId, project.id), eq(agentCommits.branch, project.workingBranch)));
    return { pullRequest };
  });
}

/**
 * Pull requests of one task point at each other: the new one and each open one on the same branch of
 * the task's other repositories get a comment with the link. Best-effort.
 */
export async function linkPullRequests(deps: PublishDeps, opened: { project: Project; url: string }, others: Project[]) {
  const { project } = opened;
  const { github, app } = withForge(deps, project.forge, project.userId);
  const comment = (app as PublishClient & Partial<IssueClient>).createComment?.bind(app);
  const linked: string[] = [];
  if (!comment) return linked;
  try {
    const token = await getUserToken(deps.db, project.userId, github);
    const say = (repository: string, number: number, url: string) =>
      comment(token, repository, number, `Part of the same task: ${url}`, undefined, true);
    const own = await app.findPullRequest(token, project.repository, project.workingBranch);
    for (const other of others) {
      const pull = await app.findPullRequest(token, other.repository, other.workingBranch);
      if (pull?.state !== "open") continue;
      await say(other.repository, pull.number, opened.url);
      if (own) await say(project.repository, own.number, pull.url);
      linked.push(pull.url);
    }
  } catch (error) {
    console.error("Could not link the pull requests:", error instanceof Error ? error.message : error);
  }
  return linked;
}
