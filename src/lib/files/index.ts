/** The file browser's view of the sandbox checkout. */
import { fileVersion, type Sandboxes } from "@/sandbox";

import { decodeText, encodeText, isWorkbookPath, WORKBOOK_NOTICE } from "./vba";
import { msg } from "@/lib/i18n";

type Files = Pick<Sandboxes, "exec" | "readFile">;

/** Hidden even when the repository does not ignore them. */
const HIDDEN_DIRS = new Set(["node_modules", ".venv", "venv", "__pycache__", ".cache", ".next"]);

export async function listFiles(sandbox: Files, projectId: string) {
  // -t tags each entry, so files deleted but still in the index ("R") can be dropped.
  const result = await sandbox.exec(projectId, [
    "git", "ls-files", "-t", "-z", "--cached", "--others", "--deleted", "--exclude-standard",
  ]);
  if (result.exitCode !== 0) throw new Error(result.stderr.toString() || msg("Could not list the files"));
  const entries = result.stdout.toString().split("\0").slice(0, -1);
  const deleted = new Set(entries.filter((e) => e.startsWith("R ")).map((e) => e.slice(2)));
  const paths = new Set(entries.map((e) => e.slice(2)));
  const hidden = (folders: string[]) => folders.some((d) => HIDDEN_DIRS.has(d));
  const empty = await sandbox.exec(projectId, ["sh", "-c", EMPTY_FOLDERS]);
  return {
    paths: [...paths].filter((p) => !deleted.has(p) && !hidden(p.split("/").slice(0, -1))),
    // Git does not track folders, so those without files are listed apart.
    folders: empty.stdout.toString().split("\0").slice(0, -1).map((p) => p.replace(/^\.\//, ""))
      .filter((p) => !hidden(p.split("/"))),
    truncated: result.truncated,
  };
}

/** Empty folders that git does not ignore. */
export const EMPTY_FOLDERS = `find . \\( -name .git -o -name node_modules -o -name .venv \\) -prune -o -mindepth 1 -type d -empty -print0 |
  { list=$(mktemp); cat >"$list"
    ignored=$(git check-ignore -z --stdin <"$list" | tr '\\0' '\\n')
    tr '\\0' '\\n' <"$list" | if [ -n "$ignored" ]; then grep -vxF -e "$ignored"; else cat; fi | tr '\\n' '\\0'
    rm -f "$list"; }`;

export type OpenFile = { content: string; version: string } | { notice: string };

export async function openFile(sandbox: Files, projectId: string, path: string): Promise<OpenFile> {
  if (isWorkbookPath(path)) return { notice: WORKBOOK_NOTICE };
  let data: Buffer;
  try {
    data = await sandbox.readFile(projectId, path);
  } catch (error) {
    if (error instanceof Error && error.message === "File is too large") {
      return { notice: "This file is too large to edit." };
    }
    throw error;
  }
  const content = decodeText(path, data);
  return content === null ? { notice: "This is a binary file." } : { content, version: fileVersion(data) };
}

/** Writes the user's text and returns the new version. With `expected`, only over that version. */
export async function saveFile(
  sandbox: Pick<Sandboxes, "readFile" | "writeFile">, projectId: string, path: string, content: string, expected?: string,
) {
  // Read for VBA's encoding; if the file changes meanwhile, `expected` still catches it.
  const previous = await sandbox.readFile(projectId, path).catch(() => null);
  const data = encodeText(path, content, previous);
  await sandbox.writeFile(projectId, path, data, expected);
  return fileVersion(data);
}
