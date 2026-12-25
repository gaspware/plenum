/** A project's schedules and what their runs did. */
import { and, asc, desc, eq, inArray } from "drizzle-orm";

import type { Db } from "@/db";
import { scheduleRuns, schedules } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { redact } from "@/lib/agents/redact";
import { nextRun } from "@/lib/schedule/time";
import { projectEnv } from "@/lib/variables";
import type { Project } from "@/lib/workspaces";

import { DEFAULT_TOKENS, MAX_SCHEDULES, WRITE_TESTS, type RunStatus, type ScheduleInput } from "./rules";
import { msg } from "@/lib/i18n";

export class ScheduleError extends Error {}

export const UNFINISHED: RunStatus[] = ["pending", "running"];
const HISTORY = 5;

export type ScheduleView = ScheduleInput & {
  id: string;
  enabled: boolean;
  nextRunAt: string;
  runs: {
    id: string; status: RunStatus; reason: string | null; at: string;
    conversationId: string | null; pullRequest: string | null;
  }[];
};

export async function listSchedules(db: Db, projectId: string): Promise<ScheduleView[]> {
  const rows = await db.select().from(schedules).where(eq(schedules.projectId, projectId))
    .orderBy(asc(schedules.createdAt));
  return Promise.all(rows.map(async (s) => {
    const history = await db.select().from(scheduleRuns).where(eq(scheduleRuns.scheduleId, s.id))
      .orderBy(desc(scheduleRuns.createdAt)).limit(HISTORY);
    return {
      id: s.id, name: s.name, prompt: s.prompt, days: s.days, time: s.time, timeZone: s.timeZone,
      openPullRequest: s.openPullRequest, testsOnly: s.testsOnly, updatesPackages: s.updatesPackages, maxTokens: s.maxTokens, maxUsd: s.maxUsd,
      enabled: s.enabled, nextRunAt: s.nextRunAt.toISOString(),
      runs: history.map((r) => ({
        id: r.id, status: r.status, reason: r.reason, at: r.dueAt.toISOString(),
        conversationId: r.conversationId, pullRequest: r.pullRequest,
      })),
    };
  }));
}

const find = async (db: Db, projectId: string, id: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ScheduleError(msg("That schedule no longer exists."));
  const [row] = await db.select().from(schedules)
    .where(and(eq(schedules.id, id), eq(schedules.projectId, projectId)));
  if (!row) throw new ScheduleError(msg("That schedule no longer exists."));
  return row;
};

/** Adds a schedule, or changes the one with `id`. Permission to open pull requests is audited. */
export async function saveSchedule(db: Db, project: Project, input: ScheduleInput, id?: string, now = new Date()) {
  const { scrub } = await projectEnv(db, project.id);
  const values = {
    ...input, name: redact(scrub(input.name)), prompt: redact(scrub(input.prompt)),
    nextRunAt: nextRun(input, now)!,
  };
  const before = id ? await find(db, project.id, id) : undefined;
  if (before) {
    await db.update(schedules).set(values).where(eq(schedules.id, before.id));
  } else {
    if ((await db.$count(schedules, eq(schedules.projectId, project.id))) >= MAX_SCHEDULES) {
      throw new ScheduleError(msg(`A project can have ${MAX_SCHEDULES} schedules. Delete one first.`));
    }
    await db.insert(schedules).values({ ...values, projectId: project.id });
  }
  if (!before) await recordAudit(db, project, "schedule", `Created “${values.name}”`);
  if (values.openPullRequest !== (before?.openPullRequest ?? false)) {
    const change = values.openPullRequest ? "may now push a branch and open pull requests" : "may no longer push";
    await recordAudit(db, project, "schedule", `“${values.name}” ${change}`);
  }
}

/** A paused schedule drops the run it had waiting; one already running finishes. */
export async function setEnabled(db: Db, project: Project, id: string, enabled: boolean, now = new Date()) {
  const schedule = await find(db, project.id, id);
  await db.update(schedules).set({ enabled, nextRunAt: nextRun(schedule, now)! }).where(eq(schedules.id, id));
  if (!enabled) {
    await db.update(scheduleRuns).set({ status: "skipped", reason: "The schedule was paused.", finishedAt: now })
      .where(and(eq(scheduleRuns.scheduleId, id), eq(scheduleRuns.status, "pending")));
  }
}

export async function runNow(db: Db, project: Project, id: string, now = new Date()) {
  await find(db, project.id, id);
  const added = await db.insert(scheduleRuns)
    .values({ scheduleId: id, projectId: project.id, dueAt: now, status: "pending" })
    .onConflictDoNothing().returning();
  if (!added.length) throw new ScheduleError(msg("This schedule already has a run that has not finished."));
}

/** The button: runs the test-writing schedule now. A new one is added paused, to be resumed if wanted. */
export async function writeTests(db: Db, project: Project, now = new Date()) {
  const find = () => db.select().from(schedules)
    .where(and(eq(schedules.projectId, project.id), eq(schedules.testsOnly, true))).orderBy(asc(schedules.createdAt)).limit(1);
  let [found] = await find();
  if (!found) {
    const { name, prompt, testsOnly } = WRITE_TESTS;
    await saveSchedule(db, project, {
      name, prompt, testsOnly, days: [1], time: "03:00", timeZone: "UTC", openPullRequest: true,
      maxTokens: DEFAULT_TOKENS, maxUsd: null,
    }, undefined, now);
    [found] = await find();
    await setEnabled(db, project, found.id, false, now);
  }
  await runNow(db, project, found.id, now);
}

export async function deleteSchedule(db: Db, project: Project, id: string) {
  const schedule = await find(db, project.id, id);
  const busy = await db.$count(scheduleRuns, and(eq(scheduleRuns.scheduleId, id), inArray(scheduleRuns.status, ["running"])));
  if (busy) throw new ScheduleError(msg("Stop its run, or wait for it to finish, before deleting the schedule."));
  await db.delete(schedules).where(eq(schedules.id, id));
  await recordAudit(db, project, "schedule", `Deleted “${schedule.name}”`);
}
