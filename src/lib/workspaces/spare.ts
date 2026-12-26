/**
 * Faster starts: a project keeps one checkout cloned and set up for its next task. Its sandbox is
 * stopped, so it takes disk and no memory. Server only.
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, projects, workspaces } from "@/db/schema";
import { ownBranch } from "@/lib/changes";
import { holdCheckout } from "@/lib/runs/engine";
import { freeSpace } from "@/lib/server/disk";
import { isStopped } from "@/lib/stop/state";
import { getMaintenance } from "@/lib/server/state";
import { Sandboxes } from "@/sandbox";
import { sandboxConfig } from "@/sandbox/config";

import { checkoutOf, prepareCheckout, type CloneDeps } from "./index";

const RETRY_MS = 30 * 60_000;
const shared = globalThis as { plenumSpares?: { busy: boolean; failed: Map<string, number> } };
const state = (shared.plenumSpares ??= { busy: false, failed: new Map() });

export type SpareDeps = {
  sandboxes?: Pick<Sandboxes, "ensure" | "stop" | "running" | "remove">;
  /** Whether there is disk to spare. */
  room?: () => Promise<boolean>;
  maxRunning?: number;
  clone?: CloneDeps;
};

const enoughDisk = async () => {
  const { minFreeGb } = await getMaintenance();
  // Twice what cleanup keeps free, so that a spare is not what sets it off.
  return !minFreeGb || (await freeSpace()).free >= 2 * minFreeGb * 1024 ** 3;
};

export async function dropSpare(db: Db, projectId: string, sandboxes: Pick<Sandboxes, "remove"> = new Sandboxes()) {
  const spares = await db.select({ id: workspaces.id }).from(workspaces)
    .where(and(eq(workspaces.projectId, projectId), eq(workspaces.spare, true)));
  for (const { id } of spares) {
    // Waits for one being prepared.
    const release = await holdCheckout(projectId, id);
    try {
      const gone = await db.delete(workspaces).where(and(eq(workspaces.id, id), eq(workspaces.spare, true))).returning();
      if (gone.length) await sandboxes.remove(id);
    } finally {
      release();
    }
  }
}

/** Prepares at most one checkout at a time, for the first project that lacks one. */
export async function prepareSpares(db: Db, deps: SpareDeps = {}) {
  if (state.busy) return;
  state.busy = true;
  try {
    const wanting = await db.select().from(projects)
      .where(and(eq(projects.fasterStarts, true), eq(projects.kind, "plenum")));
    for (const project of wanting) {
      if (Date.now() - (state.failed.get(project.id) ?? 0) < RETRY_MS) continue;
      if (await isStopped(db, project.userId)) continue;
      // The first task uses the checkout made with the project.
      if (!await db.$count(conversations, eq(conversations.projectId, project.id))) continue;
      const rows = await db.select().from(workspaces)
        .where(and(eq(workspaces.projectId, project.id), eq(workspaces.spare, true)));
      if (rows.some((row) => row.preparedAt)) continue;
      // One cut off by a restart starts over.
      if (rows.length) await dropSpare(db, project.id, deps.sandboxes);
      const sandboxes = deps.sandboxes ?? new Sandboxes();
      // Setting up runs a sandbox, which must not push out one somebody is using.
      const max = deps.maxRunning ?? sandboxConfig().maxRunning;
      if (!await (deps.room ?? enoughDisk)() || (await sandboxes.running()).length >= max) return;
      return await prepare(db, project, sandboxes, deps.clone);
    }
  } finally {
    state.busy = false;
  }
}

async function prepare(db: Db, project: typeof projects.$inferSelect, sandboxes: NonNullable<SpareDeps["sandboxes"]>, clone?: CloneDeps) {
  const id = randomUUID();
  const release = await holdCheckout(project.id, id);
  try {
    await db.insert(workspaces).values({ id, projectId: project.id, branch: ownBranch(id), spare: true });
    await prepareCheckout(db, await checkoutOf(db, project, id), clone);
    // Builds the container and pulls its image, the other slow part of a first start.
    await sandboxes.ensure(id);
    await sandboxes.stop(id);
    await db.update(workspaces).set({ preparedAt: new Date() }).where(eq(workspaces.id, id));
    state.failed.delete(project.id);
  } catch (error) {
    state.failed.set(project.id, Date.now());
    await db.delete(workspaces).where(eq(workspaces.id, id)).catch(() => {});
    await sandboxes.remove(id).catch(() => {});
    throw error;
  } finally {
    release();
  }
}
