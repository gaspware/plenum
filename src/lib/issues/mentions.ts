/**
 * A mention of the app in a comment starts a run, for authors who may use Plenum and write the repository.
 * With autopilot, a review of Plenum's own pull request needs no mention, only write access.
 */
import { and, desc, eq, isNotNull } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { agentCommits, conversations, forgeAccounts, projectMembers, projects, users, workspaces } from "@/db/schema";
import { getLimits } from "@/lib/agents/budget";
import { redact } from "@/lib/agents/redact";
import { headTail } from "@/lib/agents/truncate";
import { alertInBackground } from "@/lib/alerts";
import { hasAccess, mayRunFor } from "@/lib/auth/access";
import { allowedLogins, appUrl } from "@/lib/config";
import { withForge } from "@/lib/forges";
import { isOtherForge, type ForgeId } from "@/lib/forges/config";
import { githubApp, type Issue, type IssueClient } from "@/lib/github-app";
import { queueRun, startNext, type QueueDeps } from "@/lib/runs/queue";

import { issueContext, issueTitle } from "./context";

/** `wait` is how long a review's comments are collected before the run starts. */
export type MentionDeps = QueueDeps & { db: Db; app: IssueClient; wait?: number };

type Payload = {
  action?: string;
  repository?: { id: number; full_name: string };
  installation?: { id: number };
  issue?: { number: number; pull_request?: object };
  pull_request?: { number: number };
  review?: { body: string | null; state: string; user: { id: number; login: string; type: string } | null };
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
  /** A review comment on code, or a review that asks for something: what autopilot acts on. */
  review?: boolean;
};

export async function handleMention(event: string, data: unknown, deps?: MentionDeps) {
  const { action, repository, installation, issue, pull_request, review, comment } = data as Payload;
  const submitted = event === "pull_request_review";
  if (!submitted && event !== "issue_comment" && event !== "pull_request_review_comment") return null;
  // An approval asks for nothing; its inline comments arrive on their own.
  if (submitted && (!review?.body || !["changes_requested", "commented"].includes(review.state))) return null;
  const number = (issue ?? pull_request)?.number;
  const written = submitted ? review : comment;
  // Bots are ignored, so that Plenum cannot answer itself.
  if (action !== (submitted ? "submitted" : "created") || !repository || !installation || !number
    || written?.user?.type !== "User") return null;
  return answerMention({
    forge: "github", repository: repository.full_name, repositoryId: repository.id, installationId: installation.id,
    number, isPull: Boolean(pull_request ?? issue?.pull_request), body: written.body ?? "",
    author: { id: written.user.id, login: written.user.login },
    replyTo: event === "pull_request_review_comment" ? comment!.in_reply_to_id ?? comment!.id : undefined,
    path: comment?.path, line: comment?.line, diffHunk: comment?.diff_hunk,
    review: event !== "issue_comment",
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

/** The newest project the user owns for this repository, else one they may edit. */
async function projectFor(db: Db, userId: string, { repository, forge }: Mention) {
  const here = and(eq(projects.repository, repository), eq(projects.forge, forge));
  const [own] = await db.select().from(projects).where(and(here, eq(projects.userId, userId)))
    .orderBy(desc(projects.createdAt)).limit(1);
  if (own) return own;
  const [shared] = await db.select({ project: projects }).from(projectMembers)
    .innerJoin(projects, eq(projects.id, projectMembers.projectId))
    .where(and(here, eq(projectMembers.userId, userId), eq(projectMembers.role, "editor")))
    .orderBy(desc(projects.createdAt)).limit(1);
  return shared?.project;
}

/** Whether Plenum pushed this branch for the project. */
async function ownsBranch(db: Db, project: typeof projects.$inferSelect, branch: string) {
  const [pushed] = await db.select().from(agentCommits)
    .where(and(eq(agentCommits.projectId, project.id), eq(agentCommits.branch, branch))).limit(1);
  if (!pushed) return false;
  if (project.workingBranch === branch) return true;
  const [checkout] = await db.select().from(workspaces)
    .where(and(eq(workspaces.projectId, project.id), eq(workspaces.branch, branch))).limit(1);
  return Boolean(checkout);
}

/** Automatic rounds that led to the branch's last push. */
async function rounds(db: Db, projectId: string, branch: string) {
  const [last] = await db.select().from(agentCommits)
    .where(and(eq(agentCommits.projectId, projectId), eq(agentCommits.branch, branch)))
    .orderBy(desc(agentCommits.createdAt)).limit(1);
  return last?.attempt ?? 0;
}

/** Projects whose autopilot could act on this review, newest first. */
function autopilotProjects(db: Db, { repository, forge }: Mention) {
  return db.select().from(projects)
    .where(and(eq(projects.repository, repository), eq(projects.forge, forge), eq(projects.autopilot, true)))
    .orderBy(desc(projects.createdAt));
}

async function fromWriters(app: IssueClient, token: string, repository: string, comments: Issue["comments"]) {
  const names = [...new Set(comments.map((c) => c.author))];
  // An author who cannot be looked up, such as a deleted account, counts as one without access.
  const writes = await Promise.all(names.map((name) => app.canWrite(token, repository, name).catch(() => false)));
  const writers = new Set(names.filter((_, i) => writes[i]));
  return comments.filter((c) => writers.has(c.author));
}

/** One at a time, so that the comments of one review end up in one run. */
const queues = new Map<string, Promise<unknown>>();
function inTurn<T>(key: string, task: () => Promise<T>): Promise<T> {
  const result = (queues.get(key) ?? Promise.resolve()).then(task, task);
  queues.set(key, result.catch(() => {}));
  return result;
}

export async function answerMention(mention: Mention, deps: MentionDeps = { db: getDb(), app: githubApp }) {
  const { forge, repository, repositoryId, installationId, number, isPull, body, author, replyTo } = mention;
  const { db } = deps;
  // Asked of GitHub only for a comment that could start something.
  if (!mention.review && !body.includes("@")) return null;
  const user = await authorOf(db, mention);
  const appFor = (userId: string) => (isOtherForge(forge) ? withForge(deps, forge, userId).app : deps.app);
  // GitLab and Gitea answer with a connected account, so only a known author can be read as a mention.
  const mentioned = Boolean(user) && body.includes("@") && mentions(body, await appFor(user!.id).appSlug())
    && (await hasAccess(db, user!, allowedLogins()));
  const candidates = !mentioned && mention.review && isPull ? await autopilotProjects(db, mention) : [];
  if (!mentioned && candidates.length === 0) return null;

  // Without a mention the owner's account is used: the reviewer needs no Plenum account.
  const app = appFor(mentioned ? user!.id : candidates[0].userId);
  const token = await app.createIssueToken(installationId, repositoryId);
  try {
    if (!(await app.canWrite(token, repository, author.login))) return null;
    const reply = (text: string) => app.createComment(token, repository, number, text, replyTo, isPull);

    let project = mentioned ? await projectFor(db, user!.id, mention) : undefined;
    if (mentioned && !project) {
      await reply(`Create a Plenum project for this repository first: ${appUrl("/").href}`);
      return null;
    }

    const pull = isPull ? await app.getPull(token, repository, number) : undefined;
    if (pull?.fork) {
      if (mentioned) await reply("I did not start: this pull request comes from a fork, and Plenum only works on branches of this repository.");
      return null;
    }
    if (!project) {
      for (const candidate of candidates) {
        if (await ownsBranch(db, candidate, pull!.branch)) { project = candidate; break; }
      }
      if (!project || !(await mayRunFor(db, project.userId, allowedLogins()))) return null;
    }
    if (project.kind === "terminal") {
      if (mentioned) await reply("I did not start: this is a terminal project, where Plenum's agents do not run.");
      return null;
    }
    const autopilot = Boolean(pull) && project.autopilot && (await ownsBranch(db, project, pull!.branch));
    if (!mentioned) {
      const { ciRepairAttempts } = await getLimits(db, project.id);
      if ((await rounds(db, project.id, pull!.branch)) >= ciRepairAttempts) {
        alertInBackground(db, { projectId: project.id, alert: "repair_limit" });
        return null;
      }
    }

    const where = mention.path
      ? ` on ${mention.path}${mention.line ? ` line ${mention.line}` : ""}:\n${headTail(mention.diffHunk ?? "", 2_000)}\n`
      : ":";
    const said = `${author.login} ${mentioned ? "mentioned you" : "reviewed"}${where}\n${headTail(body, 4_000)}`;
    const projectId = project.id;
    const queued = await inTurn(projectId, async () => {
      const waiting = autopilot ? (await db.select().from(conversations)
        .where(and(eq(conversations.projectId, projectId), isNotNull(conversations.pendingMessage))))
        .find((c) => c.pendingPull?.autopilot && c.pendingPull.number === number) : undefined;
      if (waiting) {
        const added = await db.update(conversations)
          .set({ pendingMessage: redact(`${waiting.pendingMessage}\n\n${said}`) })
          .where(and(eq(conversations.id, waiting.id), isNotNull(conversations.pendingMessage))).returning();
        if (added.length) return { conversationId: waiting.id, added: true };
      }
      const context = await app.getIssue(token, repository, number, isPull);
      // A run that pushes on its own reads only the comments of people who could push.
      if (autopilot) context.comments = await fromWriters(app, token, repository, context.comments);
      const ask = autopilot
        ? "Do what the comments above ask, as far as it is a change to this pull request. " +
          "Do not commit or push; Plenum does that when you finish."
        : "Do what this comment asks.";
      const conversationId = await queueRun(
        db, projectId, issueTitle(context), `${issueContext(repository, context, forge)}\n\n${said}\n\n${ask}`,
        {
          installationId, repositoryId, number, branch: pull?.branch, replyTo,
          ...(autopilot && { autopilot: { human: mentioned } }),
        },
      );
      return { conversationId, added: false };
    });
    const { conversationId } = queued;
    if (queued.added) return { conversationId, run: null };

    const acknowledge = () => reply(`On it: ${appUrl(`/projects/${projectId}?conversation=${conversationId}`).href}`)
      .catch((e: Error) => console.error("Acknowledgement failed:", e.message));
    const wait = mentioned ? 0 : deps.wait ?? 30_000;
    if (wait) {
      await acknowledge();
      // Lost on a restart, which starts waiting runs anyway.
      setTimeout(() => void startNext(projectId, deps)
        .catch((e: Error) => console.error("Autopilot run failed:", e.message)), wait).unref();
      return { conversationId, run: null };
    }
    const run = await startNext(projectId, deps);
    // A message that was declined has had its answer. The run does not depend on the acknowledgement.
    const [row] = await db.select().from(conversations).where(eq(conversations.id, conversationId));
    if (run?.conversationId === conversationId || row.pendingMessage !== null) await acknowledge();
    return { conversationId, run };
  } finally {
    await app.revokeToken(token).catch((e: Error) => console.error("Token revoke failed:", e.message));
  }
}
