/**
 * The emergency stop: ends every run and terminal agent, revokes test links and holds back
 * schedules and waiting work until the person resumes. The owner's stop covers the whole server.
 */
import { and, eq, inArray } from "drizzle-orm";

import type { Db } from "@/db";
import { projects, queuedMessages, scheduleRuns, testLinks, users, workspaces } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { notifyIdle, stopRunsOf } from "@/lib/runs/engine";
import { Sandboxes } from "@/sandbox";

type Person = { id: string; login: string; role: "owner" | "member" };

export async function emergencyStop(db: Db, user: Person, sandbox: Pick<Sandboxes, "halt"> = new Sandboxes()) {
  // First, so that nothing new starts while the rest is stopped.
  await db.update(users).set({ stoppedAt: new Date() }).where(eq(users.id, user.id));
  const mine = await db.select({ id: projects.id }).from(projects)
    .where(user.role === "owner" ? undefined : eq(projects.userId, user.id));
  const ids = mine.map((p) => p.id);
  const runs = stopRunsOf(new Set(ids));
  let links = 0;
  let checkouts: string[] = [];
  if (ids.length) {
    links = (await db.delete(testLinks).where(inArray(testLinks.projectId, ids)).returning({ id: testLinks.id })).length;
    await db.update(queuedMessages).set({ held: true }).where(inArray(queuedMessages.projectId, ids));
    await db.update(scheduleRuns).set({ status: "stopped", finishedAt: new Date() })
      .where(and(inArray(scheduleRuns.projectId, ids), eq(scheduleRuns.status, "pending")));
    const more = await db.select({ id: workspaces.id }).from(workspaces).where(inArray(workspaces.projectId, ids));
    checkouts = [...ids, ...more.map((w) => w.id)];
  }
  await recordAudit(db, { userId: user.id }, "stop", `Stopped everything: ${runs} runs, ${links} test links`, user.login);
  // Ends terminal agents and whatever else still runs in the sandboxes. Files stay.
  const halted = await Promise.allSettled(checkouts.map((id) => sandbox.halt(id)));
  const failed = halted.filter((r) => r.status === "rejected");
  if (failed.length) console.error("Emergency stop: sandboxes not stopped:", failed.length, failed[0].reason);
  return { runs, links, failed: failed.length };
}

export async function resume(db: Db, user: Person) {
  await db.update(users).set({ stoppedAt: null }).where(eq(users.id, user.id));
  await recordAudit(db, { userId: user.id }, "stop", "Resumed", user.login);
  const mine = await db.select({ id: projects.id }).from(projects)
    .where(user.role === "owner" ? undefined : eq(projects.userId, user.id));
  // Mentions and board tasks that waited may start again.
  for (const { id } of mine) notifyIdle(id);
}
