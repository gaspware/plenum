/** How the checkout differs from the last commit, for the editor's markers and diff. */
import { decodeLines } from "./vba";
import { GIT } from "@/lib/changes";
import type { Sandboxes } from "@/sandbox";
import { workspacePath } from "@/sandbox/paths";

type Git = Pick<Sandboxes, "exec">;

/** Modified, added, untracked, deleted, renamed, or in conflict. */
export type Mark = "M" | "A" | "U" | "D" | "R" | "!";
export type FileStatus = { mark: Mark; /** Where a renamed file was. */ from?: string };
export type GitStatus = Record<string, FileStatus>;

export function parseStatus(output: string) {
  const status: GitStatus = {};
  const entries = output.split("\0");
  for (let i = 0; i < entries.length; i++) {
    const code = entries[i].slice(0, 2);
    const path = entries[i].slice(3);
    if (!path) continue;
    // A rename or copy is followed by the old path.
    const from = /[RC]/.test(code) ? entries[++i] : undefined;
    const mark: Mark =
      /U|AA|DD/.test(code) ? "!" : code === "??" ? "U" : code.includes("D") ? "D"
      : code.includes("R") ? "R" : /[AC]/.test(code) ? "A" : "M";
    status[path] = mark === "R" ? { mark, from } : { mark };
  }
  return status;
}

export async function gitStatus(sandbox: Git, checkout: string): Promise<GitStatus> {
  // Without optional locks, looking never gets in the way of a commit running elsewhere.
  const result = await sandbox.exec(checkout, [...GIT, "--no-optional-locks", "status", "--porcelain=v1", "-z", "-uall"]);
  if (result.exitCode !== 0) return {};
  const output = result.stdout.toString();
  // A cut-off list ends in half a name.
  return parseStatus(result.truncated ? output.slice(0, output.lastIndexOf("\0") + 1) : output);
}

/** The file as last committed, or null when there is no text to compare with. */
export async function committedContent(sandbox: Git, checkout: string, path: string) {
  const result = await sandbox.exec(checkout, [...GIT, "cat-file", "blob", `HEAD:${workspacePath(path)}`], {
    maxOutputBytes: 2 * 1024 * 1024,
  });
  if (result.exitCode !== 0 || result.truncated || result.stdout.includes(0)) return null;
  return decodeLines(result.stdout);
}
