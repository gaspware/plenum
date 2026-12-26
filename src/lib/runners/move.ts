/**
 * Moving a project between the server and the owner's computers. Each keeps its own files: one that
 * gets the project for the first time clones it, and one that had it finds its files as they were.
 */
import { and, eq, isNull } from "drizzle-orm";

import type { Db } from "@/db";
import { projects, runners, workspaces } from "@/db/schema";
import { getUserToken } from "@/lib/auth/tokens";
import { withForge } from "@/lib/forges";
import { cloneUrl } from "@/lib/forges/config";
import { github } from "@/lib/github";
import { githubApp } from "@/lib/github-app";
import { holdProject } from "@/lib/runs/engine";
import { Sandboxes } from "@/sandbox";
import { cloneRepository } from "@/sandbox/clone";
import { RunnerError } from "@/sandbox/placement";

import { connected } from "./hub";
import { msg } from "@/lib/i18n";

type Project = typeof projects.$inferSelect;

export async function moveProject(db: Db, project: Project, runnerId: string | null) {
  if (runnerId === project.runnerId) return;
  if (runnerId) {
    const [runner] = await db.select({ id: runners.id }).from(runners)
      .where(and(eq(runners.id, runnerId), eq(runners.userId, project.userId), isNull(runners.revokedAt)));
    if (!runner) throw new RunnerError(msg("That computer is not yours, or was removed."));
    if (!connected().includes(runner.id)) throw new RunnerError(msg("That computer is offline."));
    if (project.networkAsk) throw new RunnerError(msg("Turn off “Ask before contacting a new website” first: it works only on the server."));
  }
  const release = await holdProject(project.id);
  try {
    const rows = await db.select().from(workspaces).where(eq(workspaces.projectId, project.id));
    const checkouts = [
      { id: project.id, branch: project.workingBranch },
      ...rows.filter((row) => row.ready && !row.spare).map((row) => ({ id: row.id, branch: row.branch })),
    ];
    const sandboxes = new Sandboxes();
    // Where it was may be unreachable, which is a reason to move.
    for (const { id } of checkouts) await sandboxes.reset(id).catch(() => {});
    // The prepared one is made again on the new computer.
    for (const spare of rows.filter((row) => row.spare)) {
      await sandboxes.remove(spare.id).catch(() => {});
      await db.delete(workspaces).where(eq(workspaces.id, spare.id));
    }
    await db.update(projects).set({ runnerId, docker: false }).where(eq(projects.id, project.id));
    try {
      await cloneMissing(db, project, checkouts);
    } catch (error) {
      await db.update(projects).set({ runnerId: project.runnerId, docker: project.docker }).where(eq(projects.id, project.id));
      throw error;
    }
  } finally {
    release();
  }
}

async function cloneMissing(db: Db, project: Project, checkouts: { id: string; branch: string }[]) {
  const { github: client, app } = withForge({ db, github, app: githubApp }, project.forge, project.userId);
  const userToken = await getUserToken(db, project.userId, client);
  const repository = (await app.listRepositories(userToken)).find((r) => r.fullName === project.repository);
  if (!repository) throw new RunnerError(msg(`You or Plenum no longer have access to ${project.repository}.`));
  const token = await app.createCloneToken(repository.installationId, repository.id);
  try {
    for (const { id, branch } of checkouts) {
      const request = {
        projectId: id, url: cloneUrl(project.forge, project.repository), workingBranch: branch, token, keep: true,
      };
      // From the branch itself where it was pushed, and from the base branch where it was not.
      await cloneRepository({ ...request, baseBranch: branch }).catch((error: Error) => {
        if (!/Remote branch .* not found/i.test(error.message)) throw error;
        return cloneRepository({ ...request, baseBranch: project.baseBranch });
      });
    }
  } finally {
    await app.revokeToken(token).catch((e: Error) => console.error("Token revoke failed:", e.message));
  }
}
