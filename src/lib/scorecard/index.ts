/** Which models' changes are kept, and what each kept change cost. */
import { and, count, eq, inArray, notInArray, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { modelUsage, runs, runScores } from "@/db/schema";
import { ASSET_MODELS } from "@/lib/assets/shared";

export async function scoreRun(db: Db, runId: string, status: "done" | "stopped" | "failed", changed: boolean) {
  await db.insert(runScores).values({ runId, status, changed })
    .onConflictDoUpdate({ target: runScores.runId, set: { status, changed } });
}

export async function markDropped(db: Db, runIds: string[], dropped = true) {
  if (runIds.length) await db.update(runScores).set({ dropped }).where(inArray(runScores.runId, runIds));
}

export async function markCompared(db: Db, conversationIds: string[], won: boolean) {
  if (!conversationIds.length) return;
  const ids = db.select({ id: runs.id }).from(runs).where(inArray(runs.conversationId, conversationIds));
  await db.update(runScores).set({ won }).where(inArray(runScores.runId, ids));
}

export type Score = {
  model: string;
  /** Runs that changed files, or did not finish. */
  runs: number;
  kept: number;
  /** Of all those runs, kept or not. */
  costUsd: number;
  /** Some calls had no price, so costUsd is too low. */
  unpriced: boolean;
  compared: number;
  won: number;
};

/** A run counts for the model that wrote the most in it, with what all its models cost. Best value first. */
export async function scorecard(db: Db, userId: string): Promise<Score[]> {
  const rows = await db.select({
    runId: runScores.runId, status: runScores.status, changed: runScores.changed, dropped: runScores.dropped,
    won: runScores.won, provider: modelUsage.provider, model: modelUsage.model,
    outputTokens: sql<number>`sum(${modelUsage.outputTokens})`.mapWith(Number),
    costUsd: sql<number>`coalesce(sum(${modelUsage.costUsd}), 0)`.mapWith(Number),
    unpriced: sql<number>`${count()} - count(${modelUsage.costUsd})`.mapWith(Number),
  }).from(modelUsage)
    .innerJoin(runScores, eq(runScores.runId, modelUsage.runId))
    .where(and(eq(modelUsage.userId, userId), notInArray(modelUsage.model, ASSET_MODELS)))
    .groupBy(runScores.runId, modelUsage.provider, modelUsage.model);

  const byRun = new Map<string, typeof rows>();
  for (const row of rows) byRun.set(row.runId, [...(byRun.get(row.runId) ?? []), row]);
  const scores = new Map<string, Score>();
  for (const calls of byRun.values()) {
    const main = calls.reduce((a, b) => (b.outputTokens > a.outputTokens ? b : a));
    // Questions and plans leave nothing to keep or throw away.
    if (!main.changed && main.status === "done") continue;
    const model = `${main.provider}/${main.model}`;
    const score = scores.get(model)
      ?? { model, runs: 0, kept: 0, costUsd: 0, unpriced: false, compared: 0, won: 0 };
    scores.set(model, score);
    score.runs++;
    if (main.status === "done" && !main.dropped && main.won !== false) score.kept++;
    if (main.won !== null) score.compared++;
    if (main.won) score.won++;
    for (const call of calls) {
      score.costUsd += call.costUsd;
      score.unpriced ||= call.unpriced > 0;
    }
  }
  const perKept = (s: Score) => (s.unpriced || !s.kept ? Infinity : s.costUsd / s.kept);
  // `||`: Infinity minus Infinity is NaN.
  return [...scores.values()].sort((a, b) => perKept(a) - perKept(b) || b.kept / b.runs - a.kept / a.runs);
}
