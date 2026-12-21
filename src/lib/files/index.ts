/** The file browser's view of the sandbox checkout. */
import { fileVersion, type Sandboxes } from "@/sandbox";

type Files = Pick<Sandboxes, "exec" | "readFile">;

/** Hidden even when the repository does not ignore them. */
const HIDDEN_DIRS = new Set(["node_modules", ".venv", "venv", "__pycache__", ".cache", ".next"]);

export async function listFiles(sandbox: Files, projectId: string) {
  // -t tags each entry, so files deleted but still in the index ("R") can be dropped.
  const result = await sandbox.exec(projectId, [
    "git", "ls-files", "-t", "-z", "--cached", "--others", "--deleted", "--exclude-standard",
  ]);
  if (result.exitCode !== 0) throw new Error(result.stderr.toString() || "Could not list the files");
  const entries = result.stdout.toString().split("\0").slice(0, -1);
  const deleted = new Set(entries.filter((e) => e.startsWith("R ")).map((e) => e.slice(2)));
  const paths = new Set(entries.map((e) => e.slice(2)));
  return {
    paths: [...paths].filter((p) => !deleted.has(p) && !p.split("/").slice(0, -1).some((d) => HIDDEN_DIRS.has(d))),
    truncated: result.truncated,
  };
}

export type OpenFile = { content: string; version: string } | { notice: string };

export async function openFile(sandbox: Files, projectId: string, path: string): Promise<OpenFile> {
  let data: Buffer;
  try {
    data = await sandbox.readFile(projectId, path);
  } catch (error) {
    if (error instanceof Error && error.message === "File is too large") {
      return { notice: "This file is too large to edit." };
    }
    throw error;
  }
  const binary = { notice: "This is a binary file." };
  if (data.includes(0)) return binary;
  try {
    // ignoreBOM keeps a byte order mark, so saving does not drop it.
    const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
    return { content, version: fileVersion(data) };
  } catch {
    return binary;
  }
}
