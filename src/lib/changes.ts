/** The uncommitted changes in a project's workspace: show, discard, commit. No token is involved. */
import type { Db } from "@/db";
import { deleteUserTokens, getUserToken, ReauthRequiredError } from "@/lib/auth/tokens";
import { GitHubAuthError, type GitHubClient } from "@/lib/github";
import type { Sandboxes } from "@/sandbox";
import { withWriteLock } from "@/sandbox/lock";

export type ChangesSandbox = Pick<Sandboxes, "ensure" | "exec">;
/** `workspace` names the checkout's sandbox; the project's own id when left out. */
type Project = { id: string; workspace?: string; workingBranch: string };

/** A refusal whose message is safe to show to the user. */
export class ChangesError extends Error {}

/** The branch Plenum created for the project. */
export const ownBranch = (projectId: string) => `plenum/${projectId.slice(0, 8)}`;

/** The repository is writable by agents, so none of its hooks or helper programs run here. */
export const GIT = ["git", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "commit.gpgsign=false"];

/** Stages everything into a throwaway index, so new files show and the real index stays untouched. */
const DIFF_SCRIPT = `
set -eu
index=$(mktemp)
trap 'rm -f "$index"' EXIT
cp -p "$(git rev-parse --git-path index)" "$index"
export GIT_INDEX_FILE="$index"
git -c core.hooksPath=/dev/null -c core.fsmonitor=false add -A
git -c core.fsmonitor=false diff --cached --no-color --no-ext-diff --no-textconv HEAD --
`;

export async function run(sandbox: ChangesSandbox, projectId: string, command: string[], stdin?: string) {
  const result = await sandbox.exec(projectId, command, stdin === undefined ? {} : { stdin: Buffer.from(stdin) });
  if (result.exitCode !== 0) {
    throw new ChangesError(result.stderr.toString().trim() || result.stdout.toString().trim() || "Git failed");
  }
  return result;
}

/** Holds the write lock and checks that the workspace is still on the working branch. */
export async function onWorkingBranch<T>(sandbox: ChangesSandbox, project: Project, task: () => Promise<T>) {
  const id = project.workspace ?? project.id;
  await sandbox.ensure(id);
  return withWriteLock(id, async () => {
    const head = await run(sandbox, id, [...GIT, "branch", "--show-current"]);
    if (head.stdout.toString().trim() !== project.workingBranch) {
      throw new ChangesError(`The workspace is not on ${project.workingBranch}.`);
    }
    return task();
  });
}

export function diffChanges(sandbox: ChangesSandbox, project: Project) {
  return onWorkingBranch(sandbox, project, async () => {
    const { stdout, truncated } = await run(sandbox, project.workspace ?? project.id, ["sh", "-c", DIFF_SCRIPT]);
    return { diff: stdout.toString(), truncated };
  });
}

/** Back to the last commit. Ignored files, such as installed packages, stay. */
export function discardChanges(sandbox: ChangesSandbox, project: Project) {
  return onWorkingBranch(sandbox, project, async () => {
    await run(sandbox, project.workspace ?? project.id, [...GIT, "reset", "--quiet", "--hard", "HEAD"]);
    await run(sandbox, project.workspace ?? project.id, [...GIT, "clean", "--quiet", "-fd"]);
  });
}

export type Author = { name: string; email: string };

/** The GitHub profile's name and public email, else the login and GitHub's no-reply address. */
export async function commitAuthor(db: Db, userId: string, client: GitHubClient): Promise<Author> {
  const token = await getUserToken(db, userId, client);
  try {
    const { id, login, name, email } = await client.getUser(token);
    return { name: name || login, email: email || `${id}+${login}@users.noreply.github.com` };
  } catch (error) {
    if (!(error instanceof GitHubAuthError)) throw error;
    await deleteUserTokens(db, userId);
    throw new ReauthRequiredError();
  }
}

/** Environment variables outrank any identity set in the repository's own config. */
export const asAuthor = (author: Author) => [
  "env",
  `GIT_AUTHOR_NAME=${author.name}`, `GIT_AUTHOR_EMAIL=${author.email}`,
  `GIT_COMMITTER_NAME=${author.name}`, `GIT_COMMITTER_EMAIL=${author.email}`,
];

export function commitChanges(sandbox: ChangesSandbox, project: Project, author: Author, message: string) {
  return onWorkingBranch(sandbox, project, async () => {
    await run(sandbox, project.workspace ?? project.id, [...GIT, "add", "-A"]);
    await run(sandbox, project.workspace ?? project.id, [...asAuthor(author), ...GIT, "commit", "--quiet", "-F", "-"], message);
    const head = await run(sandbox, project.workspace ?? project.id, [...GIT, "rev-parse", "--short", "HEAD"]);
    return head.stdout.toString().trim();
  });
}
