/** A user's task board: what is queued, in which order, and whether Plenum is working through it. */
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { boards, boardTasks, projects } from "@/db/schema";
import { redact } from "@/lib/agents/redact";
import { projectEnv } from "@/lib/variables";
import { msg } from "@/lib/i18n";

export const MAX_QUEUED = 50;
export const MAX_TASK = 4_000;
const HISTORY = 20;

/** A message that is safe to show the user. */
export class BoardError extends Error {}

const queuedBy = (userId: string) => and(eq(boardTasks.userId, userId), eq(boardTasks.status, "pending"));

export async function getBoard(db: Db, userId: string) {
  const columns = {
    id: boardTasks.id, projectId: boardTasks.projectId, repository: projects.repository, prompt: boardTasks.prompt,
    status: boardTasks.status, reason: boardTasks.reason, openPullRequest: boardTasks.openPullRequest,
    conversationId: boardTasks.conversationId, pullRequest: boardTasks.pullRequest,
  };
  const tasks = () => db.select(columns).from(boardTasks).innerJoin(projects, eq(projects.id, boardTasks.projectId));
  const [state] = await db.select().from(boards).where(eq(boards.userId, userId));
  return {
    running: state?.running ?? false,
    startsAt: state?.startsAt ?? null,
    reason: state?.reason ?? null,
    queued: await tasks().where(queuedBy(userId)).orderBy(asc(boardTasks.position)),
    started: await tasks().where(and(eq(boardTasks.userId, userId), ne(boardTasks.status, "pending")))
      .orderBy(desc(sql`${boardTasks.status} = 'running'`), desc(boardTasks.finishedAt)).limit(HISTORY),
  };
}

/** Puts a task at the end of the queue. Only in the user's own projects: their keys pay for it. */
export async function addTask(
  db: Db, userId: string, input: { projectId: string; prompt: string; openPullRequest: boolean; coordinator?: boolean },
) {
  const prompt = input.prompt.trim();
  if (!prompt || prompt.length > MAX_TASK) throw new BoardError(msg(`Describe the task in at most ${MAX_TASK} characters.`));
  const [project] = /^[0-9a-f-]{36}$/i.test(input.projectId)
    ? await db.select().from(projects).where(and(eq(projects.id, input.projectId), eq(projects.userId, userId)))
    : [];
  if (!project) throw new BoardError(msg("Choose one of your projects."));
  if (project.kind === "terminal") throw new BoardError(msg("Plenum's agents do not run in a terminal project."));
  if ((await db.$count(boardTasks, queuedBy(userId))) >= MAX_QUEUED) {
    throw new BoardError(msg(`The queue holds ${MAX_QUEUED} tasks.`));
  }
  const { scrub } = await projectEnv(db, project.id);
  const [last] = await db.select({ position: sql<number>`coalesce(max(${boardTasks.position}), 0)`.mapWith(Number) })
    .from(boardTasks).where(eq(boardTasks.userId, userId));
  const [task] = await db.insert(boardTasks).values({
    userId, projectId: project.id, prompt: redact(scrub(prompt)), openPullRequest: input.openPullRequest,
    coordinator: input.coordinator, position: last.position + 1,
  }).returning({ id: boardTasks.id });
  return task.id;
}

/** Swaps a queued task with its neighbour. */
export async function moveTask(db: Db, userId: string, id: string, up: boolean) {
  await db.transaction(async (tx) => {
    const queued = await tx.select().from(boardTasks).where(queuedBy(userId)).orderBy(asc(boardTasks.position)).for("update");
    const at = queued.findIndex((t) => t.id === id);
    const other = queued[at + (up ? -1 : 1)];
    if (at < 0 || !other) return;
    await tx.update(boardTasks).set({ position: other.position }).where(eq(boardTasks.id, id));
    await tx.update(boardTasks).set({ position: queued[at].position }).where(eq(boardTasks.id, other.id));
  });
}

/** Removes a task from the board. A running one is stopped in its own page instead. */
export async function removeTask(db: Db, userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  await db.delete(boardTasks)
    .where(and(eq(boardTasks.id, id), eq(boardTasks.userId, userId), ne(boardTasks.status, "running")));
}

export async function clearFinished(db: Db, userId: string) {
  await db.delete(boardTasks).where(and(
    eq(boardTasks.userId, userId), inArray(boardTasks.status, ["opened", "changes", "unchanged", "failed", "stopped"]),
  ));
}

export async function setBoard(db: Db, userId: string, running: boolean, startsAt: Date | null = null) {
  const set = { running, startsAt, reason: null };
  await db.insert(boards).values({ userId, ...set }).onConflictDoUpdate({ target: boards.userId, set });
}
