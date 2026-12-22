/** Starts a task from an issue or pull request the user picked. */
import type { Db } from "@/db";
import { getUserToken } from "@/lib/auth/tokens";
import type { GitHubClient } from "@/lib/github";
import type { IssueClient } from "@/lib/github-app";
import { startRun, type RunDeps } from "@/lib/runs/engine";
import type { Mode } from "@/lib/runs/tools";

import { issueContext, issueTitle } from "./context";

export async function startFromIssue(
  deps: RunDeps & { db: Db; github: GitHubClient; app: Pick<IssueClient, "getIssue"> },
  project: { id: string; userId: string; repository: string },
  number: number,
  mode: Mode,
) {
  const token = await getUserToken(deps.db, project.userId, deps.github);
  const issue = await deps.app.getIssue(token, project.repository, number);
  const title = issueTitle(issue);
  const message = `${issueContext(project.repository, issue)}\n\nWork on this task.`;
  const run = await startRun(deps, { projectId: project.id, userId: project.userId, message, title, mode });
  return { id: run.conversationId, title };
}
