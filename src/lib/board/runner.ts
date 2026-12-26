/**
 * Works through each user's queue while it is on. Like a scheduled run, every task gets a new branch
 * from the base branch in its own checkout, and counts against the same budgets and sandbox limit.
 */
import { randomUUID } from "node:crypto";

import { and, asc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";

import { getDb } from "@/db";
import { boards, boardTasks, modelUsage, projects, runs, workspaces } from "@/db/schema";
import { getAccountLimits, getMemberLimits, monthStart } from "@/lib/agents/budget";
import { mayRunFor } from "@/lib/auth/access";
import { ownBranch } from "@/lib/changes";
import { reportTasks } from "@/lib/coordinator/report";
import { allowedLogins } from "@/lib/config";
import { github } from "@/lib/github";
import { githubApp } from "@/lib/github-app";
import { atCapacity, onIdle, RunActiveError, startRun, taskSlots } from "@/lib/runs/engine";
import { every } from "@/lib/schedule/ticker";
import { commitAndOpen, free, hasChanges, type ScheduleDeps } from "@/lib/schedules/runner";
import { addWorkspace, checkoutOf, createConversation, type Checkout } from "@/lib/workspaces";
import { Sandboxes } from "@/sandbox";
import { msg } from "@/lib/i18n";

export type BoardDeps = ScheduleDeps;
type Task = typeof boardTasks.$inferSelect;

const defaultDeps = (): BoardDeps => ({ db: getDb(), github, app: githubApp, sandbox: new Sandboxes() });

const update = (deps: BoardDeps, id: string, values: Partial<Task>) =>
  deps.db.update(boardTasks).set(values).where(eq(boardTasks.id, id));

/** Every task would stop at its first model call, so the queue waits instead. */
async function capReached({ db }: BoardDeps, userId: string) {
  // The user's own caps, and the ones the server's owner set for a member.
  const caps = [await getAccountLimits(db, userId), await getMemberLimits(db, userId)];
  if (caps.every((c) => c.monthlyUsd === null && c.monthlyTokens === null)) return false;
  const [month] = await db.select({
    usd: sql<number>`coalesce(sum(${modelUsage.costUsd}), 0)`.mapWith(Number),
    tokens: sql<number>`coalesce(sum(${modelUsage.inputTokens} + ${modelUsage.outputTokens}), 0)`.mapWith(Number),
  }).from(modelUsage).where(and(eq(modelUsage.userId, userId), gte(modelUsage.createdAt, monthStart())));
  return caps.some(({ monthlyUsd, monthlyTokens }) =>
    (monthlyUsd !== null && month.usd >= monthlyUsd) || (monthlyTokens !== null && month.tokens >= monthlyTokens));
}

/** Starts queued tasks in order while sandboxes are free. Returns those it started. */
export async function startQueuedTasks(deps: BoardDeps, now = new Date()) {
  const { db } = deps;
  const started: Promise<void>[] = [];
  const due = await db.select().from(boards)
    .where(and(eq(boards.running, true), or(isNull(boards.startsAt), lte(boards.startsAt, now))));
  const on = new Set(due.map((b) => b.userId));
  // A coordinator's tasks were asked for in its chat, so they do not wait for the board to be turned on.
  const asked = await db.selectDistinct({ userId: boardTasks.userId }).from(boardTasks)
    .where(and(eq(boardTasks.status, "pending"), eq(boardTasks.coordinator, true)));
  for (const userId of new Set([...on, ...asked.map((t) => t.userId)])) {
    if (await capReached(deps, userId)) {
      if (on.has(userId)) {
        await db.update(boards).set({ running: false, reason: "The monthly cap was reached." }).where(eq(boards.userId, userId));
      }
      continue;
    }
    while (!atCapacity() && (await taskSlots(db, userId))) {
      const [next] = await db.select().from(boardTasks)
        .where(and(
          eq(boardTasks.userId, userId), eq(boardTasks.status, "pending"),
          on.has(userId) ? undefined : eq(boardTasks.coordinator, true),
        ))
        .orderBy(asc(boardTasks.position)).limit(1);
      if (!next) {
        // Done, so that a task added later does not start by surprise.
        if (on.has(userId)) await db.update(boards).set({ running: false, startsAt: null }).where(eq(boards.userId, userId));
        break;
      }
      // Claimed, so that two callers cannot start the same task.
      const [claimed] = await db.update(boardTasks).set({ status: "running" })
        .where(and(eq(boardTasks.id, next.id), eq(boardTasks.status, "pending"))).returning();
      if (!claimed) continue;
      try {
        started.push((await start(deps, claimed)).done);
      } catch (error) {
        if (error instanceof RunActiveError) {
          await update(deps, claimed.id, { status: "pending" });
          break;
        }
        const reason = error instanceof Error ? error.message : String(error);
        await update(deps, claimed.id, { status: "failed", reason, finishedAt: new Date() });
        if (claimed.coordinator) await reportTasks(db, claimed.projectId);
      }
    }
  }
  return started;
}

function message({ prompt, openPullRequest }: Task) {
  const after = openPullRequest
    ? "Plenum commits your changes, pushes them and opens a pull request when you finish."
    : "Your changes stay uncommitted for the user to review.";
  return `${prompt}\n\nThis task comes from the user's queue, and nobody may be watching to answer questions. ` +
    `Do not commit or push. ${after}`;
}

const title = (task: Task) => task.prompt.split("\n")[0].slice(0, 72);

async function start(deps: BoardDeps, task: Task) {
  const { db, sandbox } = deps;
  const [project] = await db.select().from(projects).where(eq(projects.id, task.projectId));
  if (!(await mayRunFor(db, project.userId, allowedLogins()))) throw new Error(msg("The project's user no longer has access."));
  const id = randomUUID();
  await addWorkspace(db, project.id, id, ownBranch(id), project.baseBranch);
  const conversation = await createConversation(db, project.id, { title: title(task) }, id);
  let started;
  try {
    started = await startRun(
      {
        db, sandbox, client: deps.client, cloneDeps: deps.cloneDeps, unattended: true,
        after: async () => publish(deps, task, await checkoutOf(db, project, id)),
      },
      { projectId: project.id, userId: project.userId, conversationId: conversation.id, message: message(task), actor: "Task board" },
    );
  } catch (error) {
    await db.delete(workspaces).where(eq(workspaces.id, id));
    throw error;
  }
  await update(deps, task.id, { conversationId: conversation.id });
  const done = started.done.then(async () => close(deps, task.id, started.runId, await checkoutOf(db, project, id)));
  done.catch((e: Error) => console.error("Queued task could not be closed:", e.message));
  return { done };
}

async function publish(deps: BoardDeps, task: Task, checkout: Checkout) {
  if (!task.openPullRequest || !(await hasChanges(deps, checkout))) return;
  await commitAndOpen(deps, checkout, {
    title: title(task), label: "task board", prompt: task.prompt,
    opened: (pullRequest) => update(deps, task.id, { pullRequest }),
  });
}

/** Records how the task ended, and frees its sandbox when nothing in it would be lost. */
async function close(deps: BoardDeps, id: string, runId: string, checkout: Checkout) {
  const { db } = deps;
  const [task] = await db.select().from(boardTasks).where(eq(boardTasks.id, id));
  const [ran] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!task || !ran) return;
  const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, checkout.workspace));
  const changed = workspace?.ready ? await hasChanges(deps, checkout).catch(() => null) : null;
  const status = ran.status === "stopped" ? "stopped"
    : ran.status !== "done" ? "failed"
    : task.pullRequest ? "opened" : changed === false ? "unchanged" : "changes";
  await update(deps, id, { status, reason: status === "failed" ? "Open the task to see why." : null, finishedAt: new Date() });
  if (task.coordinator) await reportTasks(db, task.projectId);
  if (task.pullRequest || changed === false) await free(deps, checkout, Boolean(task.pullRequest));
}

/** Starts waiting tasks without waiting for the next tick. */
export function kickBoard(deps = defaultDeps()) {
  void startQueuedTasks(deps).catch((e: Error) => console.error("Queued task failed:", e.message));
}

export async function startBoard(deps = defaultDeps()) {
  // A task that was under way is over: it is reported, never started a second time.
  await recoverBoard(deps);
  onIdle("board", () => kickBoard(deps));
  every("board", 30_000, async () => void (await startQueuedTasks(deps)));
}

export async function recoverBoard({ db }: BoardDeps) {
  await db.update(boardTasks)
    .set({ status: "failed", reason: "The app restarted during the task.", finishedAt: new Date() })
    .where(eq(boardTasks.status, "running"));
}
