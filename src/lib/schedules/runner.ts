/**
 * Starts schedules when they are due. Each run gets a new branch from the base branch in its own
 * checkout; with the schedule's permission, Plenum then commits, pushes it and opens a pull request.
 */
import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, isNotNull, lte, notInArray } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { projects, queuedMessages, runs, scheduleRuns, schedules, workspaces } from "@/db/schema";
import { alertInBackground } from "@/lib/alerts";
import { mayRunFor } from "@/lib/auth/access";
import { getUserToken } from "@/lib/auth/tokens";
import type { ModelClient } from "@/lib/agents/client";
import { recordAudit } from "@/lib/audit";
import { isStopped } from "@/lib/stop/state";
import { NotDoneError, weakened } from "@/lib/done/check";
import { isTestFile } from "@/lib/done/rules";
import { takeStep } from "@/lib/runs/checkpoints";
import { runTests } from "@/lib/runs/proof";
import { commitAuthor, commitChanges, GIT, onWorkingBranch, ownBranch, run } from "@/lib/changes";
import { allowedLogins } from "@/lib/config";
import { withForge } from "@/lib/forges";
import { github, type GitHubClient } from "@/lib/github";
import { githubApp, type PublishClient } from "@/lib/github-app";
import { openPullRequest, pushBranch } from "@/lib/publish";
import { checkPullRequest } from "@/lib/quality";
import { atCapacity, holdCheckout, notifyIdle, onIdle, RunActiveError, startRun, StoppedError, taskSlots } from "@/lib/runs/engine";
import type { Workspace } from "@/lib/runs/tools";
import { nextRun } from "@/lib/schedule/time";
import { every } from "@/lib/schedule/ticker";
import { addWorkspace, checkoutOf, createConversation, type Checkout, type CloneDeps } from "@/lib/workspaces";
import { Sandboxes } from "@/sandbox";
import type { runGit } from "@/sandbox/clone";

import type { RunStatus } from "./rules";
import { msg } from "@/lib/i18n";

export type ScheduleDeps = {
  db: Db;
  github: GitHubClient;
  app: PublishClient;
  sandbox: Workspace & Pick<Sandboxes, "discard">;
  client?: ModelClient;
  git?: typeof runGit;
  cloneDeps?: CloneDeps;
};

type Schedule = typeof schedules.$inferSelect;
type ScheduleRun = typeof scheduleRuns.$inferSelect;

const defaultDeps = (): ScheduleDeps => ({ db: getDb(), github, app: githubApp, sandbox: new Sandboxes() });

const finish = (db: Db, id: string, status: RunStatus, reason: string | null = null) =>
  db.update(scheduleRuns).set({ status, reason, finishedAt: new Date() }).where(eq(scheduleRuns.id, id));

/**
 * Turns every due time into one run. Moving `nextRunAt` and adding the run happen together, so a
 * time is handled once even across a restart. Times missed while the app was down count as one.
 */
export async function claimDue(db: Db, now = new Date()) {
  const due = await db.select().from(schedules)
    .where(and(eq(schedules.enabled, true), lte(schedules.nextRunAt, now)));
  for (const schedule of due) {
    const [owner] = await db.select({ id: projects.userId }).from(projects).where(eq(projects.id, schedule.projectId));
    // A time that passes while everything is stopped is skipped, not made up later.
    const stopped = owner && await isStopped(db, owner.id);
    await db.transaction(async (tx) => {
      const [claimed] = await tx.update(schedules).set({ nextRunAt: nextRun(schedule, now)! })
        .where(and(eq(schedules.id, schedule.id), eq(schedules.nextRunAt, schedule.nextRunAt))).returning();
      if (!claimed || stopped) return;
      const values = { scheduleId: schedule.id, projectId: schedule.projectId, dueAt: schedule.nextRunAt };
      const added = await tx.insert(scheduleRuns).values({ ...values, status: "pending" })
        .onConflictDoNothing().returning();
      // Only one run of a schedule may be unfinished, so they do not pile up.
      if (added.length) return;
      await tx.insert(scheduleRuns)
        .values({ ...values, status: "skipped", reason: "The earlier run had not finished.", finishedAt: now })
        .onConflictDoNothing();
    });
  }
}

/** Starts waiting runs, oldest first, while sandboxes are free. Returns those it started. */
export async function startPending(deps: ScheduleDeps) {
  const { db } = deps;
  const started: Promise<void>[] = [];
  // Projects whose owner is at their task limit. Their runs wait without holding up others'.
  const blocked: string[] = [];
  while (!atCapacity()) {
    const [next] = await db.select().from(scheduleRuns)
      .where(and(eq(scheduleRuns.status, "pending"), notInArray(scheduleRuns.projectId, blocked)))
      .orderBy(asc(scheduleRuns.dueAt)).limit(1);
    if (!next) break;
    const [project] = await db.select({ userId: projects.userId }).from(projects).where(eq(projects.id, next.projectId));
    if (project && !(await taskSlots(db, project.userId))) {
      blocked.push(next.projectId);
      continue;
    }
    // Claimed, so that two callers cannot start the same run.
    const [claimed] = await db.update(scheduleRuns).set({ status: "running" })
      .where(and(eq(scheduleRuns.id, next.id), eq(scheduleRuns.status, "pending"))).returning();
    if (!claimed) continue;
    try {
      const open = await openEarlier(deps, claimed);
      if (open) {
        await finish(db, claimed.id, "skipped", `Its last pull request is still open. Merge or close it first: ${open}`);
        continue;
      }
      started.push((await start(deps, claimed)).done);
    } catch (error) {
      // Not left pending, which would hold up everyone else's schedules.
      if (error instanceof StoppedError) {
        await finish(db, claimed.id, "stopped", error.message);
        continue;
      }
      if (error instanceof RunActiveError) {
        await db.update(scheduleRuns).set({ status: "pending" }).where(eq(scheduleRuns.id, claimed.id));
        break;
      }
      await finish(db, claimed.id, "failed", error instanceof Error ? error.message : String(error));
      alertInBackground(db, { projectId: claimed.projectId, alert: "schedule_failed" });
    }
  }
  return started;
}

/**
 * The pull request of an earlier run that is still open, when this run would open one too, so that
 * they do not pile up.
 */
async function openEarlier(deps: ScheduleDeps, { scheduleId, projectId }: ScheduleRun) {
  const { db } = deps;
  const [schedule] = await db.select().from(schedules).where(eq(schedules.id, scheduleId));
  if (!schedule.openPullRequest) return null;
  const [last] = await db.select({ branch: scheduleRuns.branch }).from(scheduleRuns)
    .where(and(eq(scheduleRuns.scheduleId, scheduleId), isNotNull(scheduleRuns.pullRequest)))
    .orderBy(desc(scheduleRuns.createdAt)).limit(1);
  if (!last?.branch) return null;
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId));
  const { github, app } = withForge(deps, project.forge, project.userId);
  const token = await getUserToken(db, project.userId, github);
  const pull = await app.findPullRequest(token, project.repository, last.branch);
  return pull?.state === "open" ? pull.url : null;
}

function message({ name, prompt, openPullRequest }: Schedule) {
  const after = openPullRequest
    ? "Plenum commits your changes, pushes them and opens a pull request when you finish."
    : "Your changes stay uncommitted for the user to review.";
  return `${prompt}\n\nThis is the scheduled run “${name}”, so nobody is watching to answer questions. ` +
    `Do not commit or push. ${after} If there is nothing to do, change nothing.`;
}

async function start(deps: ScheduleDeps, entry: ScheduleRun) {
  const { db, sandbox } = deps;
  const [schedule] = await db.select().from(schedules).where(eq(schedules.id, entry.scheduleId));
  const [project] = await db.select().from(projects).where(eq(projects.id, entry.projectId));
  if (!(await mayRunFor(db, project.userId, allowedLogins()))) throw new Error(msg("The project's user no longer has access."));
  // A retry after every sandbox was busy reuses nothing: the unused checkout went with it.
  const id = randomUUID();
  await addWorkspace(db, project.id, id, ownBranch(id), project.baseBranch);
  const conversation = await createConversation(db, project.id, { title: `Scheduled: ${schedule.name}`.slice(0, 80) }, id);
  let started;
  try {
    started = await startRun(
      {
        db, sandbox, client: deps.client, cloneDeps: deps.cloneDeps, quiet: true,
        // A rule such as "update the changelog" would ask a test-writing run to change more than tests.
        ...(schedule.testsOnly && { doneRules: false as const }),
        after: async (signal) => publish(deps, entry, await checkoutOf(db, project, id), signal),
      },
      {
        projectId: project.id, userId: project.userId, conversationId: conversation.id, message: message(schedule),
        limits: { maxTokens: schedule.maxTokens, maxUsd: schedule.maxUsd }, actor: `Schedule “${schedule.name}”`,
      },
    );
  } catch (error) {
    await db.delete(workspaces).where(eq(workspaces.id, id));
    throw error;
  }
  await db.update(scheduleRuns).set({ conversationId: conversation.id, branch: ownBranch(id) }).where(eq(scheduleRuns.id, entry.id));
  const done = started.done.then(async () => close(deps, entry.id, started.runId, await checkoutOf(db, project, id)));
  done.catch((e: Error) => console.error("Scheduled run could not be closed:", e.message));
  return { done };
}

/** Commits or unpushed commits that the run left in its checkout. */
export async function hasChanges({ sandbox }: Pick<ScheduleDeps, "sandbox">, checkout: Checkout) {
  const output = async (...args: string[]) =>
    (await run(sandbox, checkout.workspace, [...GIT, ...args])).stdout.toString().trim();
  return onWorkingBranch(sandbox, checkout, async () =>
    (await output("status", "--porcelain")) !== "" ||
    (await output("rev-list", "--count", "HEAD", "--not", "--remotes")) !== "0");
}

/** While the run still holds its checkout: commit, push the run's own branch and open the pull request. */
async function publish(deps: ScheduleDeps, entry: ScheduleRun, checkout: Checkout, signal: AbortSignal) {
  const { db } = deps;
  // Read again: the permission may have been taken back while the agents worked.
  const [schedule] = await db.select().from(schedules).where(eq(schedules.id, entry.scheduleId));
  if (!schedule) return;
  if (schedule.testsOnly) await requireTestsOnly(deps, entry, checkout, signal);
  const tested = schedule.updatesPackages ? await requireWorkingUpdate(deps, entry, checkout, signal) : undefined;
  if (!schedule.openPullRequest || !(await hasChanges(deps, checkout))) return;
  await commitAndOpen(deps, checkout, {
    note: tested, title: schedule.name, label: `schedule “${schedule.name}”`, prompt: schedule.prompt,
    opened: (pullRequest) => db.update(scheduleRuns).set({ pullRequest }).where(eq(scheduleRuns.id, entry.id)),
  });
}

/** A test-writing run that changed other code, or whose tests fail, is left for the user to look at. */
async function requireTestsOnly(
  { db, sandbox }: ScheduleDeps, entry: ScheduleRun, checkout: Checkout, signal: AbortSignal,
) {
  if (!(await hasChanges({ sandbox }, checkout))) return;
  const { workspace } = checkout;
  const base = `refs/remotes/origin/${checkout.baseBranch}`;
  const now = await takeStep(sandbox, workspace, entry.id, 0);
  const { stdout } = await run(sandbox, workspace, [...GIT, "diff", "--no-renames", "--name-only", "-z", base, now, "--"]);
  const others = stdout.toString().split("\0").filter((path) => path && !isTestFile(path));
  if (others.length) throw new NotDoneError(msg(`It may change tests only, but also changed ${others.slice(0, 10).join(", ")}.`));
  const problems = await weakened(sandbox, workspace, base, now);
  if (problems.length) throw new NotDoneError(problems.join(" "));
  const tests = await runTests({ db, sandbox, projectId: checkout.id, workspace, runId: "", conversationId: "", signal });
  if (tests && !tests.passed) throw new NotDoneError(`The tests fail:\n${tests.output}`);
}

/** An update that breaks or weakens the tests is left for the user. Returns what the pull request says. */
async function requireWorkingUpdate(
  { db, sandbox }: ScheduleDeps, entry: ScheduleRun, checkout: Checkout, signal: AbortSignal,
) {
  if (!(await hasChanges({ sandbox }, checkout))) return;
  const { workspace } = checkout;
  const now = await takeStep(sandbox, workspace, entry.id, 0);
  const problems = await weakened(sandbox, workspace, `refs/remotes/origin/${checkout.baseBranch}`, now);
  if (problems.length) throw new NotDoneError(problems.join(" "));
  const tests = await runTests({ db, sandbox, projectId: checkout.id, workspace, runId: "", conversationId: "", signal });
  if (tests && !tests.passed) throw new NotDoneError(`The tests fail:\n${tests.output}`);
  return tests ? "The tests passed after the update." : "No test command is set, so the update was not tested.";
}

/** Commits what the run left, pushes its branch and opens the pull request. The caller has permission. */
export async function commitAndOpen(
  deps: ScheduleDeps, checkout: Checkout,
  { title, label, prompt, note, opened }: { title: string; label: string; prompt: string; note?: string; opened: (url: string) => Promise<unknown> },
) {
  const { db, sandbox } = deps;
  const dirty = (await run(sandbox, checkout.workspace, [...GIT, "status", "--porcelain"])).stdout.toString().trim();
  if (dirty) {
    const author = await commitAuthor(db, checkout.userId, withForge(deps, checkout.forge, checkout.userId).github);
    const commit = await commitChanges(sandbox, checkout, author, title);
    await recordAudit(db, checkout, "commit", `${commit} by ${label}`, label);
  }
  const pushed = await pushBranch(deps, checkout);
  await recordAudit(db, checkout, "push", `${pushed.commit} to ${checkout.workingBranch} by ${label}`, label);
  const quoted = prompt.split("\n").map((line) => `> ${line}`).join("\n");
  const { pullRequest } = await openPullRequest(
    deps, checkout, title, `Opened by the Plenum ${label}.\n\n**Task**\n\n${quoted}${note ? `\n\n${note}` : ""}`,
  );
  await recordAudit(db, checkout, "pull_request", `${pullRequest} by ${label}`, label);
  await opened(pullRequest);
  // A check that fails does not undo the pull request.
  const number = Number(pullRequest.split("/").at(-1));
  await checkPullRequest(db, new Sandboxes(), checkout, number)
    .catch((error: Error) => console.error("Quality checks:", error.message));
}

/** Records how the run ended, and frees its sandbox when nothing in it would be lost. */
async function close(deps: ScheduleDeps, id: string, runId: string, checkout: Checkout) {
  const { db } = deps;
  const [entry] = await db.select().from(scheduleRuns).where(eq(scheduleRuns.id, id));
  const [ran] = await db.select().from(runs).where(eq(runs.id, runId));
  // Gone with its project or schedule.
  if (!entry || !ran) return;
  const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, checkout.workspace));
  // Null when it cannot be told, and then the sandbox stays.
  const changed = workspace?.ready ? await hasChanges(deps, checkout).catch(() => null) : null;
  const status: RunStatus = ran.status === "stopped" ? "stopped"
    : ran.status !== "done" ? "failed"
    : entry.pullRequest ? "opened" : changed === false ? "unchanged" : "changes";
  await finish(db, id, status, status === "failed" ? "Open the run to see why." : null);
  const alert = status === "opened" ? "schedule_pr" : status === "changes" ? "schedule_changes"
    : status === "failed" ? "schedule_failed" : null;
  if (alert) alertInBackground(db, { projectId: checkout.id, conversationId: ran.conversationId, alert });
  if (entry.pullRequest || changed === false) await free(deps, checkout, Boolean(entry.pullRequest));
}

/**
 * Removes the sandbox and its files. The task stays: opening it clones the branch again, from
 * GitHub when it was pushed.
 */
export async function free({ db, sandbox }: ScheduleDeps, checkout: Checkout, pushed: boolean) {
  let release;
  try {
    release = await holdCheckout(checkout.id, checkout.workspace);
    // A follow-up is waiting to work here.
    const waiting = await db.$count(queuedMessages, eq(queuedMessages.projectId, checkout.id));
    if (waiting) return;
    await sandbox.discard(checkout.workspace);
    await db.update(workspaces).set({ ready: false, startFrom: pushed ? checkout.workingBranch : checkout.baseBranch })
      .where(eq(workspaces.id, checkout.workspace));
    // The undo snapshots were in the sandbox.
    await db.update(runs).set({ checkpoint: null }).where(eq(runs.workspaceId, checkout.workspace));
  } catch (error) {
    console.error("Could not free the scheduled run's sandbox:", error instanceof Error ? error.message : error);
  } finally {
    release?.();
    if (release) notifyIdle(checkout.id);
  }
}

/** Starts waiting runs without waiting for the next tick. */
export function kickSchedules(deps = defaultDeps()) {
  void startPending(deps).catch((e: Error) => console.error("Scheduled run failed:", e.message));
}

/** At startup, a run that was under way is over: it is reported, never started a second time. */
export async function recoverSchedules(db: Db) {
  await db.update(scheduleRuns)
    .set({ status: "failed", reason: "The app restarted during the run.", finishedAt: new Date() })
    .where(eq(scheduleRuns.status, "running"));
}

export async function startSchedules(deps = defaultDeps()) {
  await recoverSchedules(deps.db);
  onIdle("schedules", () => kickSchedules(deps));
  every("tasks", 30_000, async () => {
    await claimDue(deps.db);
    await startPending(deps);
  });
}
