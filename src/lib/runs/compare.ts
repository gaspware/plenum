/** One task run on two models, each in its own checkout, and keeping the better result. */
import { randomUUID } from "node:crypto";

import { and, eq, ne } from "drizzle-orm";

import type { Db } from "@/db";
import { conversations, projects, runs } from "@/db/schema";
import { getCredential } from "@/lib/agents/keys";
import type { Target } from "@/lib/agents/models";
import { ChangesError } from "@/lib/changes";
import { markCompared } from "@/lib/scorecard";
import { deleteTask, MAX_TITLE } from "@/lib/tasks";
import { createConversation } from "@/lib/workspaces";
import { sandboxConfig } from "@/sandbox/config";

import { RunActiveError, startRun, taskSlots, type RunDeps } from "./engine";
import type { Mode } from "./tools";
import { msg } from "@/lib/i18n";

export async function compareModels(
  deps: RunDeps, input: { projectId: string; userId: string; message: string; mode: Mode; models: Target[] },
) {
  const { db } = deps;
  const { projectId, userId, message, mode, models } = input;
  for (const { provider } of models) {
    if (!await getCredential(db, userId, provider)) throw new ChangesError(msg(`You have no API key for ${provider}.`));
  }
  const running = await db.$count(runs, eq(runs.status, "running"));
  if (running + models.length > sandboxConfig().maxRunning) {
    throw new RunActiveError(msg("Comparing needs two free places to run. Wait for a task to finish."));
  }
  const [project] = await db.select({ userId: projects.userId }).from(projects).where(eq(projects.id, projectId));
  if (models.length > await taskSlots(db, project.userId)) {
    throw new RunActiveError(msg("Comparing would pass the number of tasks you may run at once."));
  }
  const compareId = randomUUID();
  const started: string[] = [];
  for (const { provider, model } of models) {
    const suffix = ` · ${model.split("/").at(-1)}`.slice(0, 40);
    const conversation = await createConversation(db, projectId, {
      title: message.replace(/\s+/g, " ").slice(0, MAX_TITLE - suffix.length) + suffix,
      model: { provider, model }, compareId,
    }, randomUUID());
    await startRun(deps, { projectId, userId, conversationId: conversation.id, message, mode });
    started.push(conversation.id);
  }
  return started;
}

/** Deletes the other results, with their checkouts. */
export async function keepResult(
  db: Db, projectId: string, conversationId: string, sandboxes?: Parameters<typeof deleteTask>[3],
) {
  const [kept] = await db.select().from(conversations)
    .where(and(eq(conversations.projectId, projectId), eq(conversations.id, conversationId)));
  if (!kept?.compareId) return false;
  const others = await db.select({ id: conversations.id }).from(conversations).where(and(
    eq(conversations.projectId, projectId), eq(conversations.compareId, kept.compareId), ne(conversations.id, kept.id),
  ));
  await markCompared(db, [kept.id], true);
  // Before deleting, which takes their runs along.
  await markCompared(db, others.map((other) => other.id), false);
  for (const other of others) await deleteTask(db, projectId, other.id, sandboxes);
  await db.update(conversations).set({ compareId: null }).where(eq(conversations.id, kept.id));
  return true;
}
