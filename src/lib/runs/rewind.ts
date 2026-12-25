/** Takes back a chat's last message: the run's file changes, and everything after the message. */
import { and, desc, eq, gte, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { queuedMessages, runEvents, runs } from "@/db/schema";
import type { Mode } from "@/lib/commands";
import { ChangesError, type ChangesSandbox } from "@/lib/changes";

import { applyUndo } from "./checkpoints";
import { msg } from "@/lib/i18n";

type Project = { id: string; workspace?: string; workingBranch: string };

export type Rewound = { text: string; mode: Mode; imageIds: string[]; from: number };

/**
 * The caller keeps runs out of the checkout meanwhile. `keepFiles` leaves the files as they are,
 * for a run that can no longer be undone. Without `force`, files edited since are only reported.
 */
export async function rewind(
  db: Db, sandbox: ChangesSandbox, project: Project, conversationId: string,
  { force = false, keepFiles = false } = {},
): Promise<Rewound | { edited: string[] }> {
  const [message] = await db.select().from(runEvents).where(and(
    eq(runEvents.conversationId, conversationId),
    eq(runEvents.type, "user"),
    sql`coalesce(${runEvents.payload}->>'steered', 'false') <> 'true'`,
  )).orderBy(desc(runEvents.id)).limit(1);
  if (!message) throw new ChangesError(msg("There is no message to edit."));
  if (await db.$count(queuedMessages, eq(queuedMessages.conversationId, conversationId))) {
    throw new ChangesError(msg("Remove the queued messages first."));
  }
  const [run] = await db.select().from(runs).where(eq(runs.conversationId, conversationId))
    .orderBy(desc(runs.createdAt)).limit(1);
  if (run?.checkpoint && !run.checkpoint.undone && !keepFiles) {
    const result = await applyUndo(db, sandbox, project, run.id, { force });
    if ("edited" in result) return result;
  }
  // No longer offered for undo or redo: the message that made the changes is gone.
  if (run) await db.update(runs).set({ checkpoint: null }).where(eq(runs.id, run.id));
  await db.delete(runEvents).where(and(eq(runEvents.conversationId, conversationId), gte(runEvents.id, message.id)));
  const { text, mode, images = [] } = message.payload as { text: string; mode?: Mode; images?: { id: string }[] };
  return { text, mode: mode ?? "implement", imageIds: images.map((image) => image.id), from: message.id };
}
