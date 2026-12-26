/** The uncommitted changes in a project's workspace: show, discard, commit. No token is involved. */
import { decodeLines } from "./files/vba";
import type { Db } from "@/db";
import { deleteUserTokens, getUserToken, ReauthRequiredError } from "@/lib/auth/tokens";
import { requireForge, type OtherForge } from "@/lib/forges/config";
import { GitHubAuthError, type GitHubClient } from "@/lib/github";
import type { Sandboxes } from "@/sandbox";
import { withWriteLock } from "@/sandbox/lock";
import { msg } from "@/lib/i18n";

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
export const DIFF_SCRIPT = `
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
      throw new ChangesError(msg(`The workspace is not on ${project.workingBranch}.`));
    }
    return task();
  });
}

export function diffChanges(sandbox: ChangesSandbox, project: Project) {
  return onWorkingBranch(sandbox, project, async () => {
    const { stdout, truncated } = await run(sandbox, project.workspace ?? project.id, ["sh", "-c", DIFF_SCRIPT]);
    return { diff: decodeLines(stdout), truncated };
  });
}

export type ChangedFile = { path: string; status: "new" | "changed" | "deleted" | "renamed" | "conflict"; from?: string };

/** The files that differ from the last commit. Call while holding the working branch. */
export async function changedFiles(sandbox: ChangesSandbox, id: string): Promise<ChangedFile[]> {
  const { stdout } = await run(sandbox, id, [...GIT, "status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  const entries = stdout.toString().split("\0");
  const files: ChangedFile[] = [];
  for (let i = 0; i < entries.length; i++) {
    if (!entries[i]) continue;
    const code = entries[i].slice(0, 2);
    const path = entries[i].slice(3);
    if (code.includes("U") || code === "AA" || code === "DD") files.push({ path, status: "conflict" });
    else if (code.includes("R")) files.push({ path, status: "renamed", from: entries[++i] });
    else files.push({ path, status: code === "??" || code.includes("A") ? "new" : code.includes("D") ? "deleted" : "changed" });
  }
  return files;
}

/** A merge that was started and not yet committed. */
export async function isMerging(sandbox: ChangesSandbox, id: string) {
  return (await sandbox.exec(id, [...GIT, "rev-parse", "--quiet", "--verify", "MERGE_HEAD"])).exitCode === 0;
}

/** The picked files, with both names of a renamed one. Only paths Git itself reports are accepted. */
async function picked(sandbox: ChangesSandbox, id: string, paths: string[]) {
  const changed = await changedFiles(sandbox, id);
  const found = changed.filter((file) => paths.includes(file.path));
  if (!found.length || found.length !== new Set(paths).size) {
    throw new ChangesError(msg("The changed files are not what they were. Refresh and pick again."));
  }
  if (await isMerging(sandbox, id)) throw new ChangesError(msg("A merge is in progress, so all files go together."));
  return found.flatMap((file) => (file.from ? [file.path, file.from] : [file.path]));
}

const LITERAL = [...GIT, "--literal-pathspecs"];

/** Back to the last commit, for all files or the picked ones. Ignored files, such as installed packages, stay. */
export function discardChanges(sandbox: ChangesSandbox, project: Project, paths?: string[]) {
  return onWorkingBranch(sandbox, project, async () => {
    const id = project.workspace ?? project.id;
    if (!paths) {
      await run(sandbox, id, [...GIT, "reset", "--quiet", "--hard", "HEAD"]);
      await run(sandbox, id, [...GIT, "clean", "--quiet", "-fd"]);
      return;
    }
    const all = await picked(sandbox, id, paths);
    await run(sandbox, id, [...LITERAL, "reset", "--quiet", "HEAD", "--", ...all]);
    const tracked = (await run(sandbox, id, [...LITERAL, "ls-files", "-z", "--", ...all]))
      .stdout.toString().split("\0").filter(Boolean);
    if (tracked.length) await run(sandbox, id, [...LITERAL, "checkout", "--quiet", "HEAD", "--", ...tracked]);
    await run(sandbox, id, [...LITERAL, "clean", "--quiet", "-fd", "--", ...all]);
  });
}

export type Author = { name: string; email: string };

/** The GitHub profile's name and public email, else the login and GitHub's no-reply address. */
export async function commitAuthor(db: Db, userId: string, client: GitHubClient): Promise<Author> {
  const token = await getUserToken(db, userId, client);
  try {
    const { id, login, name, email } = await client.getUser(token);
    const { forge } = client as { forge?: OtherForge };
    const noReply = forge ? `${login}@users.noreply.${new URL(requireForge(forge).url).hostname}`
      : `${id}+${login}@users.noreply.github.com`;
    return { name: name || login, email: email || noReply };
  } catch (error) {
    if (!(error instanceof GitHubAuthError)) throw error;
    const { forge } = client as { forge?: OtherForge };
    await deleteUserTokens(db, userId, forge);
    throw new ReauthRequiredError(forge);
  }
}

/** Environment variables outrank any identity set in the repository's own config. */
export const asAuthor = (author: Author) => [
  "env",
  `GIT_AUTHOR_NAME=${author.name}`, `GIT_AUTHOR_EMAIL=${author.email}`,
  `GIT_COMMITTER_NAME=${author.name}`, `GIT_COMMITTER_EMAIL=${author.email}`,
];

export function commitChanges(
  sandbox: ChangesSandbox, project: Project, author: Author, message: string, paths?: string[],
) {
  return onWorkingBranch(sandbox, project, async () => {
    const id = project.workspace ?? project.id;
    if (paths) {
      const all = await picked(sandbox, id, paths);
      await run(sandbox, id, [...GIT, "reset", "--quiet"]);
      await run(sandbox, id, [...LITERAL, "add", "-A", "--", ...all]);
    } else {
      const conflicts = (await changedFiles(sandbox, id)).filter((file) => file.status === "conflict");
      // A file whose markers are gone counts as resolved.
      if (conflicts.length) {
        const marked = await sandbox.exec(id, [
          ...LITERAL, "grep", "--no-index", "-l", "-E", "^(<{7}|>{7}) ", "--", ...conflicts.map((file) => file.path),
        ]);
        if (marked.exitCode === 0) {
          throw new ChangesError(`Resolve the conflicts first:\n${marked.stdout.toString().trim()}`);
        }
      }
      await run(sandbox, id, [...GIT, "add", "-A"]);
    }
    await run(sandbox, id, [...asAuthor(author), ...GIT, "commit", "--quiet", "-F", "-"], message);
    const head = await run(sandbox, id, [...GIT, "rev-parse", "--short", "HEAD"]);
    return head.stdout.toString().trim();
  });
}
