/** What ends an autopilot run: its changes are committed, pushed and reported on the pull request. */
import { and, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { agentCommits, type PendingPull } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { commitAuthor, commitChanges, GIT, onWorkingBranch, run } from "@/lib/changes";
import { withForge } from "@/lib/forges";
import { github } from "@/lib/github";
import { githubApp, type IssueClient, type PublishClient } from "@/lib/github-app";
import { pushBranch, type PublishDeps } from "@/lib/publish";
import { checkoutOf, type Project } from "@/lib/workspaces";
import { Sandboxes } from "@/sandbox";

export type AutopilotDeps = PublishDeps & { app: PublishClient & IssueClient };

const defaultDeps = (db: Db): AutopilotDeps => ({ db, github, app: githubApp, sandbox: new Sandboxes() });

export function pushAfter(
  db: Db, row: Project, workspaceId: string | null, pull: PendingPull, deps = defaultDeps(db),
) {
  return async (signal: AbortSignal) => {
    const project = await checkoutOf(db, row, workspaceId);
    const { app } = withForge(deps, project.forge, project.userId);
    const say = async (text: string) => {
      const token = await app.createIssueToken(pull.installationId, pull.repositoryId);
      try {
        await app.createComment(token, project.repository, pull.number, text, pull.replyTo, true);
      } finally {
        await app.revokeToken(token);
      }
    };
    try {
      const output = async (...args: string[]) =>
        (await run(deps.sandbox, project.workspace, [...GIT, ...args])).stdout.toString().trim();
      const state = () => onWorkingBranch(deps.sandbox, project, async () => ({
        head: await output("rev-parse", "HEAD"),
        dirty: (await output("status", "--porcelain")) !== "",
        ahead: await output("rev-list", "--count", `refs/remotes/origin/${project.workingBranch}..HEAD`),
      }));
      const before = await state();
      if (!before.dirty && before.ahead === "0") return await say("I changed nothing.");
      // The count of automatic rounds goes on from the commit the run started on.
      const [from] = pull.autopilot?.human ? [] : await db.select().from(agentCommits).where(and(
        eq(agentCommits.projectId, project.id), eq(agentCommits.branch, project.workingBranch),
        eq(agentCommits.sha, await output("rev-parse", `refs/remotes/origin/${project.workingBranch}`)),
      ));
      if (before.dirty) {
        const author = await commitAuthor(db, project.userId, withForge(deps, project.forge, project.userId).github);
        const commit = await commitChanges(deps.sandbox, project, author, `Address review of #${pull.number}`);
        await recordAudit(db, project, "commit", commit, "Pull request autopilot");
      }
      signal.throwIfAborted();
      const pushed = await pushBranch(deps, project, pull.autopilot?.human ? 0 : (from?.attempt ?? 0) + 1);
      await recordAudit(db, project, "push", pushed.commit, "Pull request autopilot");
      await say(`Pushed ${pushed.commit}.`);
    } catch (error) {
      if (!signal.aborted) await say("I could not push the changes. The task in Plenum says why.").catch(() => {});
      throw error;
    }
  };
}
