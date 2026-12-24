/**
 * Undo for a run. The workspace is snapshotted before and after it, as commits kept under
 * `refs/plenum/`, which are never pushed. Undo restores only the files the run changed, so
 * other uncommitted work stays. The real index and ignored files are never touched.
 */
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { runs, type Checkpoint } from "@/db/schema";
import { ChangesError, GIT, run, type ChangesSandbox } from "@/lib/changes";
import { markDropped } from "@/lib/scorecard";
import { withWriteLock } from "@/sandbox/lock";

export type FileChange = {
  path: string;
  status: "added" | "modified" | "deleted";
  /** Null for binary files. */
  added: number | null;
  removed: number | null;
};

/** `$1` is the ref that keeps the snapshot from being garbage collected. Prints commit, HEAD, branch. */
const SNAPSHOT = `
set -eu
g() { git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c commit.gpgsign=false "$@"; }
index=$(mktemp)
trap 'rm -f "$index"' EXIT
cp -p "$(git rev-parse --git-path index)" "$index"
export GIT_INDEX_FILE="$index"
g add -A
tree=$(g write-tree)
export GIT_AUTHOR_NAME=Plenum GIT_AUTHOR_EMAIL=plenum@localhost GIT_COMMITTER_NAME=Plenum GIT_COMMITTER_EMAIL=plenum@localhost
commit=$(g commit-tree "$tree" -m checkpoint)
g update-ref "$1" "$commit"
echo "$commit"
g rev-parse HEAD
g branch --show-current
`;

/** Writes the NUL-separated paths on stdin as they are in commit `$1`. */
const CHECKOUT = `
set -eu
index=$(mktemp -u)
trap 'rm -f "$index"' EXIT
export GIT_INDEX_FILE="$index"
git -c core.hooksPath=/dev/null -c core.fsmonitor=false read-tree "$1"
git -c core.hooksPath=/dev/null -c core.fsmonitor=false checkout-index -f -z --stdin
`;

/** Removes the NUL-separated paths on stdin, and directories that this empties. */
const REMOVE = `xargs -0 sh -c 'for p; do rm -f -- "$p"; d=$(dirname -- "$p"); [ "$d" = . ] || rmdir -p -- "$d" 2>/dev/null || true; done' sh`;

async function snapshot(sandbox: ChangesSandbox, projectId: string, name: string) {
  const { stdout } = await run(sandbox, projectId, ["sh", "-c", SNAPSHOT, "sh", `refs/plenum/${name}`]);
  const [commit, head, branch = ""] = stdout.toString().split("\n");
  if (!/^[0-9a-f]{40,64}$/.test(commit)) throw new ChangesError("Could not snapshot the workspace.");
  return { commit, head, branch };
}

/** Changed paths between two snapshots. */
async function compare(sandbox: ChangesSandbox, projectId: string, from: string, to: string, format: string) {
  const { stdout, truncated } = await run(sandbox, projectId, [
    ...GIT, "diff", "--no-renames", "--no-ext-diff", "--no-textconv", format, "-z", from, to, "--",
  ]);
  if (truncated) throw new ChangesError("Too many files changed to undo this run.");
  return stdout.toString().split("\0").filter(Boolean);
}

async function statuses(sandbox: ChangesSandbox, projectId: string, from: string, to: string) {
  const parts = await compare(sandbox, projectId, from, to, "--name-status");
  const found = new Map<string, FileChange["status"]>();
  for (let i = 0; i < parts.length; i += 2) {
    found.set(parts[i + 1], parts[i] === "A" ? "added" : parts[i] === "D" ? "deleted" : "modified");
  }
  return found;
}

export async function takeCheckpoint(sandbox: ChangesSandbox, projectId: string, runId: string): Promise<Checkpoint> {
  const { commit, head, branch } = await withWriteLock(projectId, () => snapshot(sandbox, projectId, `${runId}/before`));
  return { before: commit, head, branch };
}

/** The files after a step of a run, to restart from there. */
export async function takeStep(sandbox: ChangesSandbox, projectId: string, runId: string, step: number) {
  return (await withWriteLock(projectId, () => snapshot(sandbox, projectId, `${runId}/step-${step}`))).commit;
}

/** The finished run's checkpoint and what it changed. No files means there is nothing to undo. */
export async function closeCheckpoint(
  sandbox: ChangesSandbox, projectId: string, runId: string, checkpoint: Checkpoint,
) {
  return withWriteLock(projectId, async () => {
    const { commit: after } = await snapshot(sandbox, projectId, `${runId}/after`);
    const status = await statuses(sandbox, projectId, checkpoint.before, after);
    const files: FileChange[] = (await compare(sandbox, projectId, checkpoint.before, after, "--numstat"))
      .map((line) => {
        const [added, removed, ...path] = line.split("\t");
        const count = (n: string) => (n === "-" ? null : Number(n));
        const name = path.join("\t");
        return { path: name, status: status.get(name) ?? "modified", added: count(added), removed: count(removed) };
      });
    return { checkpoint: { ...checkpoint, after }, files };
  });
}

const inCheckout = (projectId: string, workspace = projectId) =>
  and(eq(runs.projectId, projectId), sql`coalesce(${runs.workspaceId}, ${runs.projectId}) = ${workspace}`);

type Project = { id: string; workspace?: string; workingBranch: string };

export type UndoState = {
  /** The run whose changes can be undone now. */
  undo?: string;
  /** The undone run that can be restored now. */
  redo?: string;
  undone: string[];
  /** Undoable once the runs after them are undone. */
  waiting: string[];
};

/** Runs form a stack, newest first. A commit or branch switch ends it. */
async function stack(db: Db, sandbox: ChangesSandbox, project: Project) {
  const rows = await db.select({ id: runs.id, status: runs.status, checkpoint: runs.checkpoint, conversationId: runs.conversationId })
    .from(runs).where(and(inCheckout(project.id, project.workspace), isNotNull(runs.checkpoint))).orderBy(desc(runs.createdAt));
  if (!rows.length) return [];
  const id = project.workspace ?? project.id;
  await sandbox.ensure(id);
  const { stdout } = await run(sandbox, id, ["sh", "-c", "git rev-parse HEAD && git branch --show-current"]);
  const [head, branch] = stdout.toString().split("\n");
  return rows.filter((row) => row.status !== "running" && row.checkpoint!.head === head && row.checkpoint!.branch === branch)
    .map((row) => ({ ...row, checkpoint: row.checkpoint! }));
}

function targets<T extends { checkpoint: Checkpoint }>(rows: T[]) {
  const top = rows.findIndex((row) => !row.checkpoint.undone);
  return { undo: rows[top], redo: rows[(top < 0 ? rows.length : top) - 1] };
}

export async function undoState(db: Db, sandbox: ChangesSandbox, project: Project): Promise<UndoState> {
  const rows = await stack(db, sandbox, project);
  const { undo, redo } = targets(rows);
  return {
    undo: undo?.id,
    redo: redo?.id,
    undone: rows.filter((row) => row.checkpoint.undone).map((row) => row.id),
    waiting: rows.filter((row) => !row.checkpoint.undone && row !== undo).map((row) => row.id),
  };
}

/**
 * Undoes or restores one run. Without `force`, files edited since are only reported, and nothing
 * changes. The caller keeps runs out of the project meanwhile.
 */
export async function applyUndo(
  db: Db, sandbox: ChangesSandbox, project: Project, runId: string,
  { redo = false, force = false } = {},
): Promise<{ edited: string[] } | { files: string[]; conversationId: string | null }> {
  const rows = await stack(db, sandbox, project);
  const row = targets(rows)[redo ? "redo" : "undo"];
  if (row?.id !== runId) {
    throw new ChangesError(`This run can no longer be ${redo ? "restored" : "undone"}. Refresh and try again.`);
  }
  const id = project.workspace ?? project.id;
  return withWriteLock(id, async () => {
    const checkpoint = row.checkpoint;
    // Snapshotted first, so that redo also brings back edits made after the run.
    const current = (await snapshot(sandbox, id, `${runId}/${redo ? "replaced" : "redo"}`)).commit;
    // A run cut off by a restart has no `after`: everything since it started counts as its own.
    const after = checkpoint.after ?? current;
    const [from, to] = redo ? [checkpoint.before, checkpoint.redo!] : [after, checkpoint.before];
    const ran = await statuses(sandbox, id, checkpoint.before, after);
    const files = [...ran.keys()];
    const since = await statuses(sandbox, id, from, current);
    const pending = await statuses(sandbox, id, current, to);
    const edited = files.filter((file) => since.has(file) && pending.has(file));
    if (edited.length && !force) return { edited };

    const list = (paths: string[]) => paths.map((p) => `${p}\0`).join("");
    const gone = files.filter((file) => pending.get(file) === "deleted");
    const back = files.filter((file) => pending.has(file) && pending.get(file) !== "deleted");
    if (gone.length) await run(sandbox, id, ["sh", "-c", REMOVE], list(gone));
    if (back.length) await run(sandbox, id, ["sh", "-c", CHECKOUT, "sh", to], list(back));
    await db.update(runs)
      .set({ checkpoint: redo ? { ...checkpoint, undone: false } : { ...checkpoint, after, redo: current, undone: true } })
      .where(eq(runs.id, runId));
    await markDropped(db, [runId], !redo);
    return { files, conversationId: row.conversationId };
  });
}

/** After a discard, an older snapshot would bring discarded work back. */
export async function dropCheckpoints(db: Db, projectId: string, workspace = projectId) {
  await db.update(runs).set({ checkpoint: null }).where(inCheckout(projectId, workspace));
}
