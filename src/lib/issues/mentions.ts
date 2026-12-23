/** A mention of the app in a comment starts a run, for authors who may use Plenum and write the repository. */
import { and, desc, eq } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { conversations, forgeAccounts, projects, users } from "@/db/schema";
import { headTail } from "@/lib/agents/truncate";
import { hasAccess } from "@/lib/auth/access";
import { allowedLogins, appUrl } from "@/lib/config";
import { withForge } from "@/lib/forges";
import { isOtherForge, type ForgeId } from "@/lib/forges/config";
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

/** A new comment by a person, in the same terms for every forge. */
export type Mention = {
  forge: ForgeId;
  repository: string;
  repositoryId: number;
  /** 0 where the forge has no installations. */
  installationId: number;
  number: number;
  isPull: boolean;
  body: string;
  author: { id: number; login: string };
  /** A review comment, to answer in its thread. */
  replyTo?: number;
  path?: string;
  line?: number | null;
  diffHunk?: string;
};

export async function handleMention(event: string, data: unknown, deps?: MentionDeps) {
  if (event !== "issue_comment" && event !== "pull_request_review_comment") return null;
  const { action, repository, installation, issue, pull_request, comment } = data as Payload;
  const number = (issue ?? pull_request)?.number;
  // Bots are ignored, so that Plenum cannot answer itself.
  if (action !== "created" || !repository || !installation || !number || comment?.user?.type !== "User") return null;
  return answerMention({
    forge: "github", repository: repository.full_name, repositoryId: repository.id, installationId: installation.id,
    number, isPull: Boolean(pull_request ?? issue?.pull_request), body: comment.body ?? "",
    author: { id: comment.user.id, login: comment.user.login },
    replyTo: event === "pull_request_review_comment" ? comment.in_reply_to_id ?? comment.id : undefined,
    path: comment.path, line: comment.line, diffHunk: comment.diff_hunk,
  }, deps);
}

/** The Plenum user behind the comment: who signs in with GitHub, or who connected that account. */
async function authorOf(db: Db, { forge, author }: Mention) {
  if (!isOtherForge(forge)) return (await db.select().from(users).where(eq(users.githubId, author.id)))[0];
  const [found] = await db.select({ user: users }).from(forgeAccounts)
    .innerJoin(users, eq(users.id, forgeAccounts.userId))
    .where(and(eq(forgeAccounts.forge, forge), eq(forgeAccounts.externalId, author.id)));
  return found?.user;
}

export async function answerMention(mention: Mention, deps: MentionDeps = { db: getDb(), app: githubApp }) {
  const { forge, repository, repositoryId, installationId, number, isPull, body, author, replyTo } = mention;
  const { db } = deps;
  // Asked of GitHub only for a comment that could be a mention.
  if (!body.includes("@")) return null;
  const user = await authorOf(db, mention);
  if (isOtherForge(forge) && !user) return null;
  const app = isOtherForge(forge) ? withForge(deps, forge, user.id).app : deps.app;
  if (!mentions(body, await app.appSlug())) return null;
  if (!user || !(await hasAccess(db, user, allowedLogins()))) return null;

  const token = await app.createIssueToken(installationId, repositoryId);
  try {
    if (!(await app.canWrite(token, repository, author.login))) return null;
    const reply = (text: string) => app.createComment(token, repository, number, text, replyTo, isPull);

    const [project] = await db.select().from(projects)
      .where(and(eq(projects.userId, user.id), eq(projects.repository, repository), eq(projects.forge, forge)))
      .orderBy(desc(projects.createdAt)).limit(1);
    if (!project) {
      await reply(`Create a Plenum project for this repository first: ${appUrl("/").href}`);
      return null;
    }

    const pull = isPull ? await app.getPull(token, repository, number) : undefined;
    if (pull?.fork) {
      await reply("I did not start: this pull request comes from a fork, and Plenum only works on branches of this repository.");
      return null;
    }

    const context = await app.getIssue(token, repository, number, isPull);
    const where = mention.path
      ? ` on ${mention.path}${mention.line ? ` line ${mention.line}` : ""}:\n${headTail(mention.diffHunk ?? "", 2_000)}\n`
      : ":";
    const message =
      `${issueContext(repository, context, forge)}\n\n` +
      `${author.login} mentioned you${where}\n${headTail(body, 4_000)}\n\nDo what this comment asks.`;
    const conversationId = await queueRun(db, project.id, issueTitle(context), message, {
      installationId, repositoryId, number, branch: pull?.branch, replyTo,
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
