/** Stores a checkout's tracked text files, so that search also covers projects whose sandbox is stopped. */
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { indexedFiles } from "@/db/schema";
import { repositoryPath } from "@/lib/repositories";
import type { Sandboxes } from "@/sandbox";

const MAX_OUTPUT = 16 * 1024 * 1024;
const MAX_FILE = 200 * 1024;
const BATCH = 100;
/** Large and never what someone looks for. */
const SKIPPED = ["*.lock", "*lock.json", "*lock.yaml", "*.min.*", "*.map"];

/** Every line of every tracked file that git takes for text, as `path\0number\0line`. */
const GREP = ["grep", "-I", "-z", "-n", "--no-color", "-e", "", "--", ".", ...SKIPPED.map((glob) => `:(exclude)${glob}`)];

function parse(output: string, prefix: string, files: Map<string, string[]>) {
  for (const row of output.split("\n")) {
    const [path, number, ...line] = row.split("\0");
    if (!number) continue;
    const name = prefix + path;
    if (!files.has(name)) files.set(name, []);
    // Postgres text cannot hold a NUL.
    files.get(name)!.push(line.join(""));
  }
}

export async function indexFiles(
  db: Db, sandbox: Pick<Sandboxes, "exec">,
  { projectId, workspace, conversationId, repositories = [] }:
    { projectId: string; workspace: string; conversationId: string; repositories?: { dir: string }[] },
) {
  const files = new Map<string, string[]>();
  let room = MAX_OUTPUT;
  for (const dir of [null, ...repositories.map(repositoryPath)]) {
    if (room <= 0) break;
    const { exitCode, stdout, stderr, truncated } = await sandbox.exec(
      workspace, ["git", ...(dir ? ["-C", dir] : []), ...GREP], { maxOutputBytes: room, timeoutSeconds: 60 },
    );
    // 1: no tracked text. Anything else would replace the index with less than there is.
    if (exitCode > 1 && !truncated) throw new Error(stderr.toString().trim() || "git grep failed");
    room -= stdout.length;
    const output = stdout.toString();
    // A cut ends inside a line.
    parse(truncated ? output.slice(0, output.lastIndexOf("\n") + 1) : output, dir ? `${dir}/` : "", files);
  }
  const rows = [...files].flatMap(([path, lines]) => {
    const content = lines.join("\n");
    return content.length <= MAX_FILE ? [{ projectId, path, content, conversationId }] : [];
  });
  await db.transaction(async (tx) => {
    await tx.delete(indexedFiles).where(eq(indexedFiles.projectId, projectId));
    for (let at = 0; at < rows.length; at += BATCH) {
      // Another run of the project may be writing the same paths.
      await tx.insert(indexedFiles).values(rows.slice(at, at + BATCH)).onConflictDoNothing();
    }
  });
}
