/** One backup or test restore at a time, run in the background, plus the daily schedule. */
import { eq } from "drizzle-orm";

import { getDb } from "@/db";
import { users } from "@/db/schema";
import { alertOwner } from "@/lib/alerts";
import { every } from "@/lib/schedule/ticker";
import { nextRun } from "@/lib/schedule/time";

import { copyOffServer, createBackup, getSettings, getState, prune, saveState, testRestore, type Trigger } from "./index";

export type Job = { kind: "backup" } | { kind: "test"; name: string };

const shared = globalThis as { plenumBackupJob?: Job | null };

export const currentJob = () => shared.plenumBackupJob ?? null;

/** Returns false when a job is already running. */
function start(job: Job, work: () => Promise<unknown>) {
  if (shared.plenumBackupJob) return false;
  shared.plenumBackupJob = job;
  void work()
    .catch((e: Error) => console.error(`Database ${job.kind} failed:`, e.message))
    .finally(() => { shared.plenumBackupJob = null; });
  return true;
}

export function startBackup(trigger: Trigger) {
  return start({ kind: "backup" }, async () => {
    try {
      const { name } = await createBackup(process.env.DATABASE_URL!, trigger);
      await copyOffServer(name);
      await saveState({ failure: undefined });
      if (trigger === "scheduled") await prune((await getSettings()).keep);
    } catch (error) {
      await saveState({ failure: { at: new Date().toISOString(), message: (error as Error).message } });
      const [owner] = await getDb().select().from(users).where(eq(users.role, "owner"));
      if (owner && trigger === "scheduled") await alertOwner(getDb(), owner.id, "backup_failed");
      throw error;
    }
  });
}

export const startTest = (name: string) =>
  start({ kind: "test", name }, () => testRestore(process.env.DATABASE_URL!, name));

/** Whether a daily time of `hour`:00 UTC has passed since the last scheduled backup, or there was none. */
export function isDue(hour: number, lastScheduledAt: string | undefined, now: Date) {
  if (!lastScheduledAt) return true;
  const daily = { days: [0, 1, 2, 3, 4, 5, 6], time: `${String(hour).padStart(2, "0")}:00`, timeZone: "UTC" };
  return nextRun(daily, new Date(lastScheduledAt))! <= now;
}

/** Runs a missed backup as soon as the server is up, and the first one right after install. */
export async function tick(now = new Date()) {
  const { daily, hour } = await getSettings();
  if (!daily || currentJob()) return;
  if (!isDue(hour, (await getState()).lastScheduledAt, now)) return;
  // Recorded first, so a failing backup is tried once a day and not every minute.
  await saveState({ lastScheduledAt: now.toISOString() });
  startBackup("scheduled");
}

export const startBackupSchedule = () => every("backups", 60_000, tick);
