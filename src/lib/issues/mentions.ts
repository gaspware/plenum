/** A mention of the app in a comment starts a run, for authors who may use Plenum and write the repository. */
import { and, desc, eq } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { conversations, projects, users } from "@/db/schema";
import { headTail } from "@/lib/agents/truncate";
import { hasAccess } from "@/lib/auth/access";
import { allowedLogins, appUrl } from "@/lib/config";
import { githubApp, type IssueClient } from "@/lib/github-app";
import { queueRun, startNext, type QueueDeps } from "@/lib/runs/queue";

import { issueContext, issueTitle } from "./context";

export type MentionDeps = QueueDeps & { db: Db; app: IssueClient };

type Payload = {
  action?: string;
  repository?: { id: number; full_name: string };
  installation?: { id: number };
  issue?: { number: number; pull_request?: object };
  pull_request?: { number: number };
  comment?: {
    id: number; body: string | null; user: { id: number; login: string; type: string } | null;
    in_reply_to_id?: number; path?: string; line?: number | null; diff_hunk?: string;
  };
};

/** Quoted and code text does not count as a mention. */
export function mentions(body: string, slug: string) {
  const prose = body.replace(/```[\s\S]*?(```|(?![\s\S]))|`[^`\n]*`|^\s*>.*$/gm, " ");
  return new RegExp(`(^|[^\\w@/])@${slug}(?![\\w-])`, "i").test(prose);
}

export async function handleMention(
  event: string,
  data: unknown,
  deps: MentionDeps = { db: getDb(), app: githubApp },
) {
  if (event !== "issue_comment" && event !== "pull_request_review_comment") return null;
  const { action, repository, installation, issue, pull_request, comment } = data as Payload;
  const number = (issue ?? pull_request)?.number;
  // Bots are ignored, so that Plenum cannot answer itself.
  if (action !== "created" || !repository || !installation || !number || comment?.user?.type !== "User") return null;
  const body = comment.body ?? "";
  const { db, app } = deps;
  if (!body.includes("@") || !mentions(body, await app.appSlug())) return null;

  const [user] = await db.select().from(users).where(eq(users.githubId, comment.user.id));
  if (!user || !(await hasAccess(db, user, allowedLogins()))) return null;

  const token = await app.createIssueToken(installation.id, repository.id);
  try {
    if (!(await app.canWrite(token, repository.full_name, comment.user.login))) return null;
    const replyTo = event === "pull_request_review_comment" ? comment.in_reply_to_id ?? comment.id : undefined;
    const reply = (text: string) => app.createComment(token, repository.full_name, number, text, replyTo);

    const [project] = await db.select().from(projects)
      .where(and(eq(projects.userId, user.id), eq(projects.repository, repository.full_name)))
      .orderBy(desc(projects.createdAt)).limit(1);
    if (!project) {
      await reply(`Create a Plenum project for this repository first: ${appUrl("/").href}`);
      return null;
    }

    const isPull = Boolean(pull_request ?? issue?.pull_request);
    const pull = isPull ? await app.getPull(token, repository.full_name, number) : undefined;
    if (pull?.fork) {
      await reply("I did not start: this pull request comes from a fork, and Plenum only works on branches of this repository.");
      return null;
    }

    const context = await app.getIssue(token, repository.full_name, number);
    const where = comment.path
      ? ` on ${comment.path}${comment.line ? ` line ${comment.line}` : ""}:\n${headTail(comment.diff_hunk ?? "", 2_000)}\n`
      : ":";
    const message =
      `${issueContext(repository.full_name, context)}\n\n` +
      `${comment.user.login} mentioned you${where}\n${headTail(body, 4_000)}\n\nDo what this comment asks.`;
    const conversationId = await queueRun(db, project.id, issueTitle(context), message, pull && {
      installationId: installation.id, repositoryId: repository.id, number, branch: pull.branch, replyTo,
    });
    const run = await startNext(project.id, deps);
    // A message that was declined has had its answer. The run does not depend on the acknowledgement.
    const [queued] = await db.select().from(conversations).where(eq(conversations.id, conversationId));
    if (run?.conversationId === conversationId || queued.pendingMessage !== null) {
      await reply(`On it: ${appUrl(`/projects/${project.id}?conversation=${conversationId}`).href}`)
        .catch((e: Error) => console.error("Acknowledgement failed:", e.message));
    }
    return { conversationId, run };
  } finally {
    await app.revokeToken(token).catch((e: Error) => console.error("Token revoke failed:", e.message));
  }
}
