/**
 * Fixes a dependency alert in its own task and checkout. When the agents succeed, Plenum commits,
 * pushes the task's branch and opens a pull request.
 */
import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import type { Db } from "@/db";
import { workspaces } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { commitAuthor, commitChanges, ownBranch } from "@/lib/changes";
import { openPullRequest, pushBranch } from "@/lib/publish";
import { startRun } from "@/lib/runs/engine";
import { hasChanges, type ScheduleDeps } from "@/lib/schedules/runner";
import { addWorkspace, checkoutOf, createConversation, type Project } from "@/lib/workspaces";

import { fixMessage, type DependencyAlert } from "./alerts";

export async function startFix(deps: ScheduleDeps & { db: Db }, project: Project, alert: DependencyAlert) {
  const { db, sandbox } = deps;
  const id = randomUUID();
  const title = `Update ${alert.name}`.slice(0, 80);
  await addWorkspace(db, project.id, id, ownBranch(id), project.baseBranch);
  const conversation = await createConversation(db, project.id, { title }, id);

  const publish = async () => {
    const checkout = await checkoutOf(db, project, id);
    if (!(await hasChanges(deps, checkout))) return;
    const author = await commitAuthor(db, project.userId, deps.github);
    const commit = await commitChanges(sandbox, checkout, author, title);
    await recordAudit(db, checkout, "commit", `${commit} by a dependency fix`, "a dependency fix");
    const pushed = await pushBranch(deps, checkout);
    await recordAudit(db, checkout, "push", `${pushed.commit} to ${checkout.workingBranch} by a dependency fix`, "a dependency fix");
    const links = alert.advisories.map((a) => `- ${a.url}`).join("\n");
    const { pullRequest } = await openPullRequest(deps, checkout, title, `Opened by Plenum to fix:\n\n${links}`);
    await recordAudit(db, checkout, "pull_request", pullRequest, "a dependency fix");
  };

  try {
    await startRun(
      { db, sandbox, client: deps.client, cloneDeps: deps.cloneDeps, unattended: true, after: publish },
      {
        projectId: project.id, userId: project.userId, conversationId: conversation.id, actor: "Dependency fix",
        message: `${fixMessage(alert)}\n\nDo not commit or push. Plenum commits your changes and opens a pull request when you finish.`,
      },
    );
  } catch (error) {
    await db.delete(workspaces).where(eq(workspaces.id, id));
    throw error;
  }
  return { id: conversation.id, title };
}
