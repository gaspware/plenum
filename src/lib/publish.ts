/** Push, pull request and branch updates. Tokens stay in the app and the git container, never the sandbox. */
import { and, desc, eq, isNotNull } from "drizzle-orm";

import type { Db } from "@/db";
import { agentCommits } from "@/db/schema";
import { deleteUserTokens, getUserToken, ReauthRequiredError } from "@/lib/auth/tokens";
import { asAuthor, ChangesError, GIT, onWorkingBranch, run, type Author, type ChangesSandbox } from "@/lib/changes";
import { GitHubAuthError, type GitHubClient } from "@/lib/github";
import { GitHubRequestError, type PublishClient, type Repository } from "@/lib/github-app";
import { listRepositories } from "@/lib/projects/create";
import { FETCH_SCRIPT, PUSH_SCRIPT, runGit } from "@/sandbox/clone";

export type PublishDeps = {
  db: Db;
  github: GitHubClient;
  app: PublishClient;
  sandbox: ChangesSandbox;
  git?: typeof runGit;
};
type Project = {
  id: string; workspace?: string; userId: string; repository: string; baseBranch: string; workingBranch: string;
};

const url = (project: Project) => `https://github.com/${project.repository}.git`;

/** Runs a task against the project's repository, after checking the user can still access it. */
async function onGitHub<T>(
  deps: PublishDeps,
  project: Project,
  task: (repository: Repository, userToken: string) => Promise<T>,
) {
  const { db, github, app } = deps;
  try {
    const repository = (await listRepositories({ db, github, app }, project.userId))
      .find((r) => r.fullName === project.repository);
    if (!repository) throw new ChangesError(`You or the GitHub App no longer have access to ${project.repository}.`);
    return await task(repository, await getUserToken(db, project.userId, github));
  } catch (error) {
    if (error instanceof GitHubRequestError) throw new ChangesError(error.message);
    if (!(error instanceof GitHubAuthError)) throw error;
    await deleteUserTokens(db, project.userId);
    throw new ReauthRequiredError();
  }
}

/** One git container run with its own installation token, revoked afterwards. */
async function withToken(
  { app, git = runGit }: PublishDeps,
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
async function fetchBase(deps: PublishDeps, project: Project, repository: Repository) {
  const head = await output(deps, project, "rev-parse", "HEAD");
  const commit = await withToken(
    deps,
    deps.app.createCloneToken(repository.installationId, repository.id),
    { projectId: project.workspace ?? project.id, script: FETCH_SCRIPT, args: [url(project), head, project.baseBranch] },
  );
  await output(deps, project, "update-ref", baseRef(project), commit);
}

export function branchStatus(deps: PublishDeps, project: Project) {
  return onGitHub(deps, project, async (repository, userToken) => {
    const local = await onWorkingBranch(deps.sandbox, project, async () => {
      await fetchBase(deps, project, repository);
      return {
        behind: Number(await output(deps, project, "rev-list", "--count", `HEAD..${baseRef(project)}`)),
        dirty: (await output(deps, project, "status", "--porcelain")) !== "",
      };
    });
    const pullRequest = await deps.app.findPullRequest(userToken, project.repository, project.workingBranch);
    return { ...local, baseBranch: project.baseBranch, pullRequest };
  });
}

/** Merges the latest base branch. Uncommitted changes are set aside and put back, once the user agrees. */
export function updateBranch(deps: PublishDeps, project: Project, author: Author, confirmed: boolean) {
  return onGitHub(deps, project, (repository) =>
    onWorkingBranch(deps.sandbox, project, async () => {
      if (!confirmed && (await output(deps, project, "status", "--porcelain"))) {
        throw new ChangesError("There are uncommitted changes. Confirm the update.");
      }
      await fetchBase(deps, project, repository);
      const merge = await deps.sandbox.exec(project.workspace ?? project.id, [
        ...asAuthor(author), ...GIT, "merge", "--quiet", "--no-edit", "--autostash", baseRef(project),
      ]);
      if (merge.exitCode !== 0) {
        // Restores the autostash too. Fails harmlessly when the merge never started.
        await deps.sandbox.exec(project.workspace ?? project.id, [...GIT, "merge", "--abort"]);
        const reason = merge.stdout.toString().trim() || merge.stderr.toString().trim();
        throw new ChangesError(`Could not update from ${project.baseBranch}; nothing changed.\n${reason}`);
      }
      return { conflicts: (await output(deps, project, "diff", "--name-only", "--diff-filter=U")) !== "" };
    }));
}

/** `attempt` counts the automatic repairs that led to this commit. */
export function pushBranch(deps: PublishDeps, project: Project, attempt = 0) {
  return onGitHub(deps, project, (repository) => {
    if (project.workingBranch === repository.defaultBranch) {
      throw new ChangesError(`Plenum does not push to ${repository.defaultBranch}, the default branch.`);
    }
    return onWorkingBranch(deps.sandbox, project, async () => {
      const head = await output(deps, project, "rev-parse", "HEAD");
      // Recorded first: CI can report before the push returns.
      await recordCommit(deps.db, project, head, attempt);
      await withToken(
        deps,
        deps.app.createPushToken(repository.installationId, repository.id),
        { projectId: project.workspace ?? project.id, script: PUSH_SCRIPT, args: [url(project), head, project.workingBranch] },
      );
      return { commit: head.slice(0, 7) };
    });
  });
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
  return onGitHub(deps, project, async (_, userToken) => {
    const pullRequest = await deps.app.createPullRequest(userToken, project.repository, {
      head: project.workingBranch,
      base: project.baseBranch,
      title,
      body,
    });
    await deps.db.update(agentCommits).set({ pullRequest })
      .where(and(eq(agentCommits.projectId, project.id), eq(agentCommits.branch, project.workingBranch)));
    return { pullRequest };
  });
}
