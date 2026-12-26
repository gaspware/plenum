/** Writes uploaded files into a checkout. Nothing is committed here. */
import { isWorkbookPath } from "@/lib/files/vba";
import type { Sandboxes } from "@/sandbox";
import { withWriteLock } from "@/sandbox/lock";

import { isImportPath, isSecret, MAX_BATCH_BYTES, MAX_BATCH_FILES, MAX_IMPORT_FILE } from "./rules";
import { msg } from "@/lib/i18n";

const MAX_BODY = 8 * 1024 * 1024;

export type ImportSandbox = Pick<Sandboxes, "ensure" | "exec" | "writeFile">;
export type ImportResult = {
  written: string[];
  /** Likely secrets that were not written. */
  secrets: string[];
  /** Likely secrets that were written and hidden from git. */
  hidden: string[];
  failed: { path: string; error: string }[];
};

/** Git reads these as patterns, so every special character is escaped. */
const excludeLine = (path: string) => `/${path.replace(/[\\*?[\]#! ]/g, "\\$&")}\n`;

const ADD_EXCLUDE = `f=$(git rev-parse --git-path info/exclude) && mkdir -p "$(dirname "$f")" && { echo; cat; } >> "$f"`;

export async function importFiles(
  sandbox: ImportSandbox, workspace: string, files: { path: string; content: Buffer }[], includeSecrets: boolean,
) {
  const result: ImportResult = { written: [], secrets: [], hidden: [], failed: [] };
  const plain: typeof files = [];
  let secret: typeof files = [];
  for (const file of files) {
    if (isWorkbookPath(file.path)) result.failed.push({ path: file.path, error: msg("Workbooks are not imported") });
    else if (!isImportPath(file.path)) result.failed.push({ path: file.path, error: msg("That path is not allowed") });
    else if (file.content.length > MAX_IMPORT_FILE) result.failed.push({ path: file.path, error: msg("File is too large") });
    else if (isSecret(file.path, file.content.toString("latin1"))) secret.push(file);
    else plain.push(file);
  }
  if (!includeSecrets) {
    result.secrets = secret.map((file) => file.path);
    secret = [];
  }
  await sandbox.ensure(workspace);
  if (secret.length) {
    // Ignoring does nothing for a tracked file, whose change would then be committed with the rest.
    const tracked = await withWriteLock(workspace, () => sandbox.exec(workspace,
      ["git", "-c", "core.fsmonitor=false", "--literal-pathspecs", "ls-files", "-z", "--", ...secret.map((file) => file.path)]));
    if (tracked.exitCode !== 0) throw new Error(msg("Could not check which files git already has."));
    const known = new Set(tracked.stdout.toString().split("\0"));
    result.secrets = secret.filter((file) => known.has(file.path)).map((file) => file.path);
    secret = secret.filter((file) => !known.has(file.path));
  }
  if (secret.length) {
    // Before the files exist, so that no commit can pick one up.
    const excluded = await withWriteLock(workspace, () => sandbox.exec(workspace, ["sh", "-c", ADD_EXCLUDE],
      { stdin: Buffer.from(secret.map((file) => excludeLine(file.path)).join("")) }));
    if (excluded.exitCode !== 0) throw new Error(msg("Could not hide the secret files from git, so nothing was written."));
  }
  for (const file of [...plain, ...secret]) {
    try {
      await sandbox.writeFile(workspace, file.path, file.content);
      (secret.includes(file) ? result.hidden : result.written).push(file.path);
    } catch (error) {
      result.failed.push({ path: file.path, error: error instanceof Error ? error.message : msg("Could not write it") });
    }
  }
  return result;
}

/** `{ files: [{ path, content: base64 }], includeSecrets? }`. */
export async function handleImport(request: Request, sandbox: ImportSandbox, workspace: string) {
  // A larger body is cut off by the proxy before it gets here.
  if (Number(request.headers.get("content-length")) > MAX_BODY) return new Response(msg("Send fewer files at once."), { status: 413 });
  const body = await request.json().catch(() => null);
  const list: unknown = body?.files;
  if (
    !Array.isArray(list) || !list.length || list.length > MAX_BATCH_FILES ||
    !list.every((file) => typeof file?.path === "string" && typeof file?.content === "string")
  ) return new Response("Invalid request", { status: 400 });
  const files = list.map((file) => ({ path: file.path as string, content: Buffer.from(file.content as string, "base64") }));
  if (files.reduce((sum, file) => sum + file.content.length, 0) > MAX_BATCH_BYTES) {
    return new Response(msg("Send fewer files at once."), { status: 413 });
  }
  try {
    return Response.json(await importFiles(sandbox, workspace, files, body.includeSecrets === true));
  } catch (error) {
    return new Response(error instanceof Error ? error.message : "Import failed", { status: 400 });
  }
}
