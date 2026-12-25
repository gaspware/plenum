/**
 * Frees disk before it fills: rebuildable folders, then old Plenum images, then the files of idle tasks
 * whose work is all pushed. Stops as soon as enough is free.
 */
import { and, eq, max } from "drizzle-orm";

import { getDb, type Db } from "@/db";
import { conversations, projects, queuedMessages, runs, workspaces } from "@/db/schema";
import { isRunActive } from "@/lib/runs/engine";
import { every } from "@/lib/schedule/ticker";
import { Sandboxes } from "@/sandbox";
import { ClaudeSandboxes, parseKey } from "@/sandbox/claude";
import { sandboxConfig } from "@/sandbox/config";

import { freeCheckout, freeSpace, listCheckouts, SAVED, type Checkout } from "./disk";
import { getMaintenance, saveMaintenance } from "./state";

const GB = 1024 ** 3;
const IDLE_MS = 3 * 24 * 60 * 60_000;
const MAX_LOG = 100;

type Cleaner = Pick<Sandboxes, "ensure" | "exec" | "discard" | "stop" | "running" | "diskUsage" | "pruneImages">;

export type Deps = {
  sandboxes: Cleaner;
  /** Checkouts where a terminal agent is running. */
  agents: () => Promise<string[]>;
  free: () => Promise<number>;
  maxRunning: number;
};

const deps = (): Deps => ({
  sandboxes: new Sandboxes(sandboxConfig(), true),
  agents: async () => (await new ClaudeSandboxes().running()).map((key) => parseKey(key).checkout),
  free: async () => (await freeSpace()).free,
  maxRunning: sandboxConfig().maxRunning,
});

const label = ({ repository, task }: Checkout) => `${repository ?? "a left-over checkout"}${task ? ` (${task})` : ""}`;

const note = (what: string) =>
  saveMaintenance((now) => ({ log: [{ at: new Date().toISOString(), what }, ...now.log].slice(0, MAX_LOG) }));

/** A task's files may go when it has been quiet for a while, and nothing waits to run in it. */
async function isFinished(db: Db, id: string, now: number) {
  const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, id));
  if (!workspace) return true; // Left over: no task uses it.
  if (workspace.spare) return Boolean(workspace.preparedAt); // Nobody's yet.
  if (!workspace.ready) return false;
  const [project] = await db.select().from(projects).where(eq(projects.id, workspace.projectId));
  // Deleting a checkout also deletes its services' data, which git cannot vouch for.
  if (project.services?.length) return false;
  const [{ last }] = await db.select({ last: max(runs.createdAt) }).from(runs).where(eq(runs.workspaceId, id));
  if (now - (last ?? workspace.createdAt).getTime() < IDLE_MS) return false;
  const [queued] = await db.select({ id: queuedMessages.id }).from(queuedMessages)
    .innerJoin(conversations, eq(queuedMessages.conversationId, conversations.id))
    .where(eq(conversations.workspaceId, id)).limit(1);
  const waiting = await db.select({ message: conversations.pendingMessage }).from(conversations)
    .where(eq(conversations.workspaceId, id));
  return !queued && !waiting.some((c) => c.message);
}

export async function cleanUp(db: Db, { sandboxes, agents, free, maxRunning }: Deps = deps(), now = Date.now()) {
  const { minFreeGb } = await getMaintenance();
  const enough = async () => await free() >= minFreeGb * GB;
  if (!minFreeGb || await enough()) return;
  const checkouts = await listCheckouts(db, sandboxes);
  if (!checkouts) return;

  /** Runs `work` in a checkout nobody is using, and leaves its sandbox stopped again. */
  const quietly = async (checkout: Checkout, work: () => Promise<void>) => {
    const { id } = checkout;
    const running = await sandboxes.running();
    // Starting one more than the limit allows would stop someone else's.
    if (isRunActive(id) || running.includes(id) || running.length >= maxRunning || (await agents()).includes(id)) return;
    try {
      await work();
    } catch (error) {
      console.error(`Could not clean up ${id}:`, (error as Error).message);
    } finally {
      await sandboxes.stop(id).catch(() => {});
    }
  };

  for (const checkout of checkouts.filter((c) => c.kind !== "orphan")) {
    if (await enough()) return;
    await quietly(checkout, async () => {
      const before = await free();
      if (await freeCheckout(db, checkout.id, "prune", sandboxes) && await free() > before) {
        await note(`Removed dependencies and builds of ${label(checkout)}.`);
      }
    });
  }

  if (await enough()) return;
  const images = await sandboxes.pruneImages();
  if (images) await note(`Removed old Plenum images (${(images / GB).toFixed(1)} GB).`);

  for (const checkout of checkouts.filter((c) => c.kind !== "main")) {
    if (await enough()) return;
    if (!await isFinished(db, checkout.id, now)) continue;
    await quietly(checkout, async () => {
      const removed = await freeCheckout(db, checkout.id, "remove", sandboxes, async () => {
        await sandboxes.ensure(checkout.id);
        return (await sandboxes.exec(checkout.id, ["sh", "-c", SAVED])).exitCode === 0;
      });
      // A spare is made again when there is room, not cloned on next use.
      if (removed) await db.delete(workspaces).where(and(eq(workspaces.id, checkout.id), eq(workspaces.spare, true)));
      if (removed) await note(`Removed the files of ${label(checkout)}. All of its work was pushed.`);
    });
  }
}

export const startCleanup = () => every("cleanup", 60 * 60_000, () => cleanUp(getDb()));
