/** One backup or test restore at a time, run in the background, plus the daily schedule. */
import { eq } from "drizzle-orm";

import { getDb } from "@/db";
import { users } from "@/db/schema";
import { alertOwner } from "@/lib/alerts";

import { createBackup, getSettings, getState, prune, saveState, testRestore, type Trigger } from "./index";

export type Job = { kind: "backup" } | { kind: "test"; name: string };

const shared = globalThis as { plenumBackupJob?: Job | null; plenumBackupSchedule?: boolean };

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
      await createBackup(process.env.DATABASE_URL!, trigger);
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

/** The latest time of day the schedule asked for that has passed. */
export function lastSlot(hour: number, now: Date) {
  const slot = new Date(now);
  slot.setUTCHours(hour, 0, 0, 0);
  if (slot > now) slot.setUTCDate(slot.getUTCDate() - 1);
  return slot;
}

/** Runs a missed backup as soon as the server is up, and the first one right after install. */
export async function tick(now = new Date()) {
  const { daily, hour } = await getSettings();
  if (!daily || currentJob()) return;
  const { lastScheduledAt } = await getState();
  if (lastScheduledAt && new Date(lastScheduledAt) >= lastSlot(hour, now)) return;
  // Recorded first, so a failing backup is tried once a day and not every minute.
  await saveState({ lastScheduledAt: now.toISOString() });
  startBackup("scheduled");
}

export function startBackupSchedule() {
  if (shared.plenumBackupSchedule) return;
  shared.plenumBackupSchedule = true;
  const check = () => void tick().catch((e: Error) => console.error("Could not check the backup schedule:", e.message));
  check();
  setInterval(check, 60_000).unref();
}
