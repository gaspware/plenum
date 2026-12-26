/**
 * Undo for a run. The workspace is snapshotted before and after it, as commits kept under
 * `refs/plenum/`, which are never pushed. Undo restores only the files the run changed, so
 * other uncommitted work stays. The real index and ignored files are never touched.
 */
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { runs, type Checkpoint } from "@/db/schema";
import { ChangesError, GIT, run, type ChangesSandbox } from "@/lib/changes";
import { inRepository, repositoryPath } from "@/lib/repositories";
import { markDropped } from "@/lib/scorecard";
import { withWriteLock } from "@/sandbox/lock";
import { msg } from "@/lib/i18n";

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
  if (!/^[0-9a-f]{40,64}$/.test(commit)) throw new ChangesError(msg("Could not snapshot the workspace."));
  return { commit, head, branch };
}

/** Changed paths between two snapshots. */
async function compare(sandbox: ChangesSandbox, projectId: string, from: string, to: string, format: string) {
  const { stdout, truncated } = await run(sandbox, projectId, [
    ...GIT, "diff", "--no-renames", "--no-ext-diff", "--no-textconv", format, "-z", from, to, "--",
  ]);
  if (truncated) throw new ChangesError(msg("Too many files changed to undo this run."));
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

export async function takeCheckpoint(
  sandbox: ChangesSandbox, projectId: string, runId: string, repositories: { dir: string }[] = [],
): Promise<Checkpoint> {
  return withWriteLock(projectId, async () => {
    const { commit, head, branch } = await snapshot(sandbox, projectId, `${runId}/before`);
    const checkpoint: Checkpoint = { before: commit, head, branch };
    for (const repository of repositories) {
      const taken = await snapshot(inRepository(sandbox, repository), projectId, `${runId}/before`);
      (checkpoint.repos ??= {})[repository.dir] = { before: taken.commit, head: taken.head };
    }
    return checkpoint;
  });
}

/** The files after a step of a run, to restart from there. */
export async function takeStep(sandbox: ChangesSandbox, projectId: string, runId: string, step: number) {
  return (await withWriteLock(projectId, () => snapshot(sandbox, projectId, `${runId}/step-${step}`))).commit;
}

async function changesSince(sandbox: ChangesSandbox, projectId: string, runId: string, before: string, prefix = "") {
  const { commit: after } = await snapshot(sandbox, projectId, `${runId}/after`);
  const status = await statuses(sandbox, projectId, before, after);
  const files: FileChange[] = (await compare(sandbox, projectId, before, after, "--numstat"))
    .map((line) => {
      const [added, removed, ...path] = line.split("\t");
      const count = (n: string) => (n === "-" ? null : Number(n));
      const name = path.join("\t");
      return { path: prefix + name, status: status.get(name) ?? "modified", added: count(added), removed: count(removed) };
    });
  return { after, files };
}

/** The finished run's checkpoint and what it changed. No files means there is nothing to undo. */
export async function closeCheckpoint(
  sandbox: ChangesSandbox, projectId: string, runId: string, checkpoint: Checkpoint,
) {
  return withWriteLock(projectId, async () => {
    const main = await changesSince(sandbox, projectId, runId, checkpoint.before);
    const files = main.files;
    const repos: NonNullable<Checkpoint["repos"]> = {};
    for (const [dir, point] of Object.entries(checkpoint.repos ?? {})) {
      const found = await changesSince(
        inRepository(sandbox, { dir }), projectId, runId, point.before, `${repositoryPath({ dir })}/`,
      );
      // Only those the run changed: a commit elsewhere must not end this run's undo.
      if (found.files.length) repos[dir] = { ...point, after: found.after };
      files.push(...found.files);
    }
    const closed: Checkpoint = { ...checkpoint, after: main.after };
    if (checkpoint.repos) closed.repos = repos;
    return { checkpoint: closed, files };
  });
}

const inCheckout = (projectId: string, workspace = projectId) =>
  and(eq(runs.projectId, projectId), sql`coalesce(${runs.workspaceId}, ${runs.projectId}) = ${workspace}`);

type Project = { id: string; workspace?: string; workingBranch: string };
type Point = NonNullable<Checkpoint["repos"]>[string];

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
  // A repository that was taken out of the project has no commit to compare, and nothing left to undo.
  const heads = new Map<string, string | null>();
  for (const dir of new Set(rows.flatMap((row) => Object.keys(row.checkpoint!.repos ?? {})))) {
    heads.set(dir, await run(inRepository(sandbox, { dir }), id, ["git", "rev-parse", "HEAD"])
      .then((result) => result.stdout.toString().trim(), () => null));
  }
  const present = (checkpoint: Checkpoint): Checkpoint => checkpoint.repos
    ? { ...checkpoint, repos: Object.fromEntries(Object.entries(checkpoint.repos).filter(([dir]) => heads.get(dir) !== null)) }
    : checkpoint;
  return rows.filter((row) => row.status !== "running" && row.checkpoint!.head === head && row.checkpoint!.branch === branch)
    .map((row) => ({ ...row, checkpoint: present(row.checkpoint!) }))
    .filter((row) => Object.entries(row.checkpoint.repos ?? {}).every(([dir, point]) => heads.get(dir) === point.head));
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
    throw new ChangesError(msg(`This run can no longer be ${redo ? "restored" : "undone"}. Refresh and try again.`));
  }
  const id = project.workspace ?? project.id;
  return withWriteLock(id, async () => {
    const checkpoint = row.checkpoint;
    const parts = [
      { dir: "", box: sandbox, point: checkpoint as Point, prefix: "" },
      ...Object.entries(checkpoint.repos ?? {}).map(([dir, point]) => (
        { dir, box: inRepository(sandbox, { dir }), point: point as Point, prefix: `${repositoryPath({ dir })}/` }
      )),
    ];
    // Everything is compared before anything is written, so that a refusal changes nothing.
    const plans = [];
    const edited: string[] = [];
    for (const { dir, box, point, prefix } of parts) {
      // Snapshotted first, so that redo also brings back edits made after the run.
      const current = (await snapshot(box, id, `${runId}/${redo ? "replaced" : "redo"}`)).commit;
      // A run cut off by a restart has no `after`: everything since it started counts as its own.
      const after = point.after ?? current;
      const [from, to] = redo ? [point.before, point.redo!] : [after, point.before];
      const ran = await statuses(box, id, point.before, after);
      const files = [...ran.keys()];
      const since = await statuses(box, id, from, current);
      const pending = await statuses(box, id, current, to);
      edited.push(...files.filter((file) => since.has(file) && pending.has(file)).map((file) => prefix + file));
      plans.push({ dir, box, prefix, to, files, pending, stored: redo ? point : { ...point, after, redo: current } });
    }
    if (edited.length && !force) return { edited };

    const list = (paths: string[]) => paths.map((p) => `${p}\0`).join("");
    for (const { box, files, pending, to } of plans) {
      const gone = files.filter((file) => pending.get(file) === "deleted");
      const back = files.filter((file) => pending.has(file) && pending.get(file) !== "deleted");
      if (gone.length) await run(box, id, ["sh", "-c", REMOVE], list(gone));
      if (back.length) await run(box, id, ["sh", "-c", CHECKOUT, "sh", to], list(back));
    }
    const [main, ...others] = plans;
    const next: Checkpoint = { ...checkpoint, ...main.stored, undone: !redo };
    if (others.length) next.repos = Object.fromEntries(others.map(({ dir, stored }) => [dir, stored]));
    await db.update(runs).set({ checkpoint: next }).where(eq(runs.id, runId));
    await markDropped(db, [runId], !redo);
    return { files: plans.flatMap((plan) => plan.files.map((file) => plan.prefix + file)), conversationId: row.conversationId };
  });
}

/** After a discard, an older snapshot would bring discarded work back. */
export async function dropCheckpoints(db: Db, projectId: string, workspace = projectId) {
  await db.update(runs).set({ checkpoint: null }).where(inCheckout(projectId, workspace));
}
