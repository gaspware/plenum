/** Puts the workspace on the branch a mention belongs to before its run. */
import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { projects, type PendingPull } from "@/db/schema";
import { GIT, ownBranch, run } from "@/lib/changes";
import { appUrl } from "@/lib/config";
import { githubApp, type IssueClient } from "@/lib/github-app";
import { emit } from "@/lib/runs/events";
import type { Workspace } from "@/lib/runs/tools";
import { Sandboxes } from "@/sandbox";
import { FETCH_SCRIPT, runGit } from "@/sandbox/clone";
import { withWriteLock } from "@/sandbox/lock";

export type PullDeps = { db: Db; sandbox?: Workspace; app?: IssueClient; git?: typeof runGit };
type Project = typeof projects.$inferSelect;

/** A reason that is safe to post on GitHub. */
class Declined extends Error {}

async function checkOut(deps: PullDeps, project: Project, pull: PendingPull) {
  const { db, sandbox = new Sandboxes(), app = githubApp, git = runGit } = deps;
  const branch = pull.branch ?? project.homeBranch ?? ownBranch(project.id);
  // An issue mention that needs no switch runs on whatever the workspace holds.
  if (!pull.branch && project.workingBranch === branch) return;
  await sandbox.ensure(project.id);
  await withWriteLock(project.id, async () => {
    const output = async (...args: string[]) =>
      (await run(sandbox, project.id, [...GIT, ...args])).stdout.toString().trim();
    if (await output("status", "--porcelain")) {
      throw new Declined("the Plenum workspace has uncommitted changes. Commit or discard them, then mention me again.");
    }

    if (pull.branch) {
      const token = await app.createCloneToken(pull.installationId, pull.repositoryId);
      let commit: string;
      try {
        const url = `https://github.com/${project.repository}.git`;
        const args = [url, await output("rev-parse", "HEAD"), branch];
        const result = await git({ projectId: project.id, script: FETCH_SCRIPT, args, token });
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
        } catch (error) {
          if (previous) await output("switch", "--quiet", previous);
          throw error;
        }
      } else {
        await output("switch", "--quiet", "-c", branch, commit);
      }
    } else {
      await output("switch", "--quiet", branch);
    }
    await db.update(projects).set({ workingBranch: branch }).where(eq(projects.id, project.id));
  });
}

/** False when the run must not start; a GitHub comment and the conversation then say why. */
export async function preparePull(deps: PullDeps, project: Project, conversationId: string, pull: PendingPull) {
  try {
    await checkOut(deps, project, pull);
    return true;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const reason = error instanceof Declined ? detail : `I could not check out ${pull.branch ?? project.homeBranch ?? ownBranch(project.id)}.`;
    await emit(deps.db, conversationId, {
      type: "notice",
      text: `Not started: ${error instanceof Declined ? reason : `${reason}\n${detail}`}`,
    });
    const app = deps.app ?? githubApp;
    try {
      const token = await app.createIssueToken(pull.installationId, pull.repositoryId);
      try {
        const link = appUrl(`/projects/${project.id}?conversation=${conversationId}`).href;
        await app.createComment(token, project.repository, pull.number, `I did not start: ${reason}\n${link}`, pull.replyTo);
      } finally {
        await app.revokeToken(token);
      }
    } catch (e) {
      console.error("Could not say why a run was not started:", e instanceof Error ? e.message : e);
    }
    return false;
  }
}
