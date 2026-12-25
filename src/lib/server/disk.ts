/** What each checkout takes on disk, and what can be freed. */
import { statfs } from "node:fs/promises";
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, projects, workspaces } from "@/db/schema";
import { ownBranch } from "@/lib/changes";
import { holdCheckout, isRunActive, notifyIdle, RunActiveError } from "@/lib/runs/engine";
import { Sandboxes } from "@/sandbox";
import { sandboxConfig } from "@/sandbox/config";
import { msg } from "@/lib/i18n";

export type Checkout = {
  id: string;
  projectId?: string;
  repository?: string;
  /** The task, for a checkout of its own. */
  task?: string;
  /** `main` was cloned with the project and stays; `task` can be cloned again; nothing uses an `orphan`. */
  kind: "main" | "task" | "orphan";
  bytes: number;
};

export async function freeSpace() {
  const { bavail, blocks, bsize } = await statfs("/");
  return { free: bavail * bsize, total: blocks * bsize };
}

/** Largest first. Null when Docker may not be asked for sizes. */
export async function listCheckouts(db: Db, sandboxes: Pick<Sandboxes, "diskUsage"> = new Sandboxes(sandboxConfig(), true)) {
  const sizes = await sandboxes.diskUsage();
  if (!sizes) return null;
  const mains = await db.select().from(projects);
  const tasks = await db.select({ id: workspaces.id, projectId: workspaces.projectId, task: conversations.title })
    .from(workspaces).leftJoin(conversations, eq(conversations.workspaceId, workspaces.id));
  const repository = new Map(mains.map((p) => [p.id, p.repository]));
  return [...sizes].map(([id, bytes]): Checkout => {
    if (repository.has(id)) return { id, bytes, kind: "main", projectId: id, repository: repository.get(id) };
    const task = tasks.find((t) => t.id === id);
    if (!task) return { id, bytes, kind: "orphan" };
    return { id, bytes, kind: "task", projectId: task.projectId, repository: repository.get(task.projectId), task: task.task ?? undefined };
  }).sort((a, b) => b.bytes - a.bytes);
}

/** Git-ignored folders that a build or install brings back. */
const REBUILDABLE = "*/node_modules/|*/.next/|*/dist/|*/build/|*/target/|*/.venv/|*/__pycache__/";

export const PRUNE = `
set -eu
git -c core.fsmonitor=false ls-files -z --others --ignored --exclude-standard --directory |
  xargs -0 -r sh -c 'for p; do case "/$p" in
    ${REBUILDABLE}) rm -rf -- "$p" ;;
  esac; done' sh
`;

/**
 * Succeeds only when nothing would be lost by deleting the checkout: no uncommitted, stashed or
 * unpushed work, and no ignored files other than ones a build brings back.
 */
export const SAVED = `
set -eu
[ -d .git ]
g() { git -c core.fsmonitor=false "$@"; }
out=$(g status --porcelain --untracked-files=all); [ -z "$out" ]
out=$(g stash list); [ -z "$out" ]
out=$(g rev-list -n 1 HEAD --branches --not --remotes); [ -z "$out" ]
g ls-files -z --others --ignored --exclude-standard --directory |
  xargs -0 -r sh -c 'for p; do case "/$p" in ${REBUILDABLE}) ;; *) exit 1 ;; esac; done' sh
`;

type Deps = Pick<Sandboxes, "ensure" | "exec" | "discard">;

/**
 * `prune` removes rebuildable folders. `remove` deletes a task's or an orphan's files altogether,
 * unless `allow`, asked while no run can start there, says no. Returns whether it did anything.
 */
export async function freeCheckout(
  db: Db, id: string, action: "prune" | "remove", sandboxes: Deps = new Sandboxes(sandboxConfig(), true),
  allow: () => Promise<boolean> = async () => true,
) {
  const [project] = await db.select().from(projects).where(eq(projects.id, id));
  const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, id));
  if (action === "remove" && project) throw new Error(msg("A project's first checkout cannot be removed."));
  const projectId = project?.id ?? workspace?.projectId;
  if (!projectId) {
    if (action !== "remove" || !await allow()) return false;
    await sandboxes.discard(id);
    return true;
  }
  if (isRunActive(id)) throw new RunActiveError(msg("Stop the task first."));
  const release = await holdCheckout(projectId, id);
  try {
    if (!await allow()) return false;
    if (action === "prune") {
      await sandboxes.ensure(id);
      const result = await sandboxes.exec(id, ["sh", "-c", PRUNE]);
      if (result.exitCode !== 0) throw new Error(result.stderr.toString() || msg("Could not clean up."));
    } else {
      await sandboxes.discard(id);
      // Cloned again on next use, from its own branch if that was pushed.
      await db.update(workspaces)
        .set({ ready: false, ...(workspace.branch === ownBranch(id) && !workspace.startFrom && { startFrom: workspace.branch }) })
        .where(eq(workspaces.id, id));
    }
    return true;
  } finally {
    release();
    notifyIdle(projectId);
  }
}
