/** Readies the checkout a mention runs in before its run. */
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { workspaces, type PendingPull } from "@/db/schema";
import { GIT, run } from "@/lib/changes";
import { appUrl } from "@/lib/config";
import { withForge } from "@/lib/forges";
import { cloneUrl } from "@/lib/forges/config";
import { githubApp, type IssueClient } from "@/lib/github-app";
import { emit } from "@/lib/runs/events";
import { checkoutOf, prepareCheckout, type Checkout, type CloneDeps, type Project } from "@/lib/workspaces";
import type { Workspace } from "@/lib/runs/tools";
import { Sandboxes } from "@/sandbox";
import { FETCH_SCRIPT, runGit } from "@/sandbox/clone";
import { withWriteLock } from "@/sandbox/lock";

export type PullDeps = { db: Db; sandbox?: Workspace; app?: IssueClient; git?: typeof runGit; cloneDeps?: CloneDeps };
/** A reason that is safe to post on GitHub. */
class Declined extends Error {}

/** Clones a new checkout, or brings an existing one up to date with the pull request's branch. */
async function checkOut(deps: PullDeps, project: Checkout, pull: PendingPull, fresh: boolean) {
  const { db, sandbox = new Sandboxes(), git = runGit } = deps;
  const { app } = withForge({ db, app: deps.app ?? githubApp }, project.forge, project.userId);
  // Also clones again a checkout whose sandbox was removed.
  await prepareCheckout(db, project, deps.cloneDeps);
  if (fresh) return;
  const branch = pull.branch;
  // An issue mention runs on whatever its checkout holds.
  if (!branch) return;
  const id = project.workspace;
  await sandbox.ensure(id);
  await withWriteLock(id, async () => {
    const output = async (...args: string[]) =>
      (await run(sandbox, id, [...GIT, ...args])).stdout.toString().trim();
    if (await output("status", "--porcelain")) {
      throw new Declined("the Plenum workspace has uncommitted changes. Commit or discard them, then mention me again.");
    }
    const token = await app.createCloneToken(pull.installationId, pull.repositoryId);
    let commit: string;
    try {
      const url = cloneUrl(project.forge, project.repository);
      const args = [url, await output("rev-parse", "HEAD"), branch];
      const result = await git({ projectId: id, script: FETCH_SCRIPT, args, token });
      if (result.exitCode !== 0) throw new Error(result.stderr.toString().trim() || "Git failed");
      commit = result.stdout.toString().trim();
    } finally {
      await app.revokeToken(token).catch((e: Error) => console.error("Token revoke failed:", e.message));
    }
    await output("update-ref", `refs/remotes/origin/${branch}`, commit);

    const previous = await output("branch", "--show-current");
    if (await output("branch", "--list", branch)) {
      await output("switch", "--quiet", branch);
      try {
        // Keeps local commits that are not pushed yet.
        await output("merge", "--quiet", "--ff-only", commit);
        // Autopilot pushes, so it must not take the user's own commits along.
        if (pull.autopilot && (await output("rev-parse", "HEAD")) !== commit) {
          throw new Declined("the Plenum workspace has commits that are not pushed. Push them, then mention me again.");
        }
      } catch (error) {
        if (previous) await output("switch", "--quiet", previous);
        throw error;
      }
    } else {
      await output("switch", "--quiet", "-c", branch, commit);
    }
  });
}

/** False when the run must not start; a comment there and the conversation then say why. */
export async function preparePull(
  deps: PullDeps, project: Project, conversationId: string, pull: PendingPull, workspaceId: string | null,
) {
  let branch = pull.branch;
  try {
    const checkout = await checkoutOf(deps.db, project, workspaceId);
    branch ??= checkout.workingBranch;
    const fresh = workspaceId !== null && !(await deps.db.select().from(workspaces)
      .where(eq(workspaces.id, workspaceId)))[0]?.ready;
    await checkOut(deps, checkout, pull, fresh);
    return true;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const reason = error instanceof Declined ? detail : `I could not check out ${branch ?? "the branch"}.`;
    await emit(deps.db, conversationId, {
      type: "notice",
      text: `Not started: ${error instanceof Declined ? reason : `${reason}\n${detail}`}`,
    });
    const { app } = withForge({ db: deps.db, app: deps.app ?? githubApp }, project.forge, project.userId);
    try {
      const token = await app.createIssueToken(pull.installationId, pull.repositoryId);
      try {
        const link = appUrl(`/projects/${project.id}?conversation=${conversationId}`).href;
        await app.createComment(
          token, project.repository, pull.number, `I did not start: ${reason}\n${link}`, pull.replyTo, Boolean(pull.branch),
        );
      } finally {
        await app.revokeToken(token);
      }
    } catch (e) {
      console.error("Could not say why a run was not started:", e instanceof Error ? e.message : e);
    }
    return false;
  }
}
