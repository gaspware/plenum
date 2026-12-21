import { and, count, eq, lt, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { modelUsage, projectLimits, projects, runs } from "@/db/schema";

import { estimateCost, type Slot, type Target } from "./models";

export type Limits = Omit<typeof projectLimits.$inferSelect, "projectId">;

export const DEFAULT_LIMITS: Limits = {
  runTokens: 200_000,
  projectTokens: 2_000_000,
  runUsd: null,
  projectUsd: null,
  maxSteps: 40,
  maxSubagentCalls: 12,
  ciRepairAttempts: 2,
};

export type LimitName =
  "run token budget" | "project token budget" | "run cost budget" | "project cost budget" |
  "model step limit" | "sub-agent call limit";

/** Stops the run. The message names the limit, for the conversation. */
export class BudgetError extends Error {
  constructor(readonly limit: LimitName) {
    super(`Run stopped: the ${limit} was reached. Raise it in project settings to continue.`);
    this.name = "BudgetError";
  }
}

export async function getLimits(db: Db, projectId: string): Promise<Limits> {
  const [row] = await db.select().from(projectLimits).where(eq(projectLimits.projectId, projectId));
  return row ?? DEFAULT_LIMITS;
}

export async function saveLimits(db: Db, projectId: string, limits: Limits) {
  await db.insert(projectLimits).values({ projectId, ...limits })
    .onConflictDoUpdate({ target: projectLimits.projectId, set: limits });
}

export async function createRun(db: Db, projectId: string) {
  const [run] = await db.insert(runs).values({ projectId }).returning();
  return run;
}

/** Call before starting a sub-agent. */
export async function countSubagentCall(db: Db, runId: string) {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  const { maxSubagentCalls } = await getLimits(db, run.projectId);
  const updated = await db.update(runs).set({ subagentCalls: sql`${runs.subagentCalls} + 1` })
    .where(and(eq(runs.id, runId), lt(runs.subagentCalls, maxSubagentCalls))).returning();
  if (updated.length === 0) throw new BudgetError("sub-agent call limit");
}

/** Token and estimated cost totals, including calls still in flight. */
export async function usageTotals(db: Db, column: "projectId" | "runId", id: string) {
  const [row] = await db.select({
    inputTokens: sql<number>`coalesce(sum(${modelUsage.inputTokens}), 0)`.mapWith(Number),
    outputTokens: sql<number>`coalesce(sum(${modelUsage.outputTokens}), 0)`.mapWith(Number),
    costUsd: sql<number>`coalesce(sum(${modelUsage.costUsd}), 0)`.mapWith(Number),
    calls: count(),
  }).from(modelUsage).where(eq(modelUsage[column], id));
  return row;
}

type Call = Target & { projectId: string; runId: string; slot: Slot; inputTokens: number; outputTokens: number };

/**
 * Checks every limit and records the call's estimate in one transaction. The project row is
 * locked, so concurrent agents cannot both spend the same remaining budget.
 */
export async function reserveCall(db: Db, call: Call) {
  return db.transaction(async (tx) => {
    await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, call.projectId)).for("update");
    const limits = await getLimits(tx, call.projectId);
    const run = await usageTotals(tx, "runId", call.runId);
    const project = await usageTotals(tx, "projectId", call.projectId);
    const tokens = call.inputTokens + call.outputTokens;
    const costUsd = estimateCost(call, call.inputTokens, call.outputTokens);
    const over = (used: typeof run, max: number) => used.inputTokens + used.outputTokens + tokens > max;

    if (run.calls >= limits.maxSteps) throw new BudgetError("model step limit");
    if (over(run, limits.runTokens)) throw new BudgetError("run token budget");
    if (over(project, limits.projectTokens)) throw new BudgetError("project token budget");
    if (costUsd !== null) {
      if (limits.runUsd !== null && run.costUsd + costUsd > limits.runUsd) throw new BudgetError("run cost budget");
      if (limits.projectUsd !== null && project.costUsd + costUsd > limits.projectUsd) {
        throw new BudgetError("project cost budget");
      }
    }
    const [row] = await tx.insert(modelUsage).values({ ...call, costUsd }).returning({ id: modelUsage.id });
    return row.id;
  });
}

/** Replaces the estimate with what the provider reported. */
export async function settleCall(db: Db, id: string, target: Target, inputTokens: number, outputTokens: number) {
  await db.update(modelUsage)
    .set({ inputTokens, outputTokens, costUsd: estimateCost(target, inputTokens, outputTokens) })
    .where(eq(modelUsage.id, id));
}

export async function releaseCall(db: Db, id: string) {
  await db.delete(modelUsage).where(eq(modelUsage.id, id));
}
