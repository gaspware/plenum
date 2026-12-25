import { and, count, eq, gte, lt, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { accountLimits, memberLimits, modelUsage, projectLimits, projects, runs, users } from "@/db/schema";

import { estimateCost, type CacheUse, type Slot, type Target } from "./models";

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
  "model step limit" | "sub-agent call limit" | "monthly cost cap" | "monthly token cap" |
  "member cost budget" | "member token budget" | "schedule token budget" | "schedule cost budget";

/** Stops the run. The message names the limit, for the conversation. */
export class BudgetError extends Error {
  constructor(readonly limit: LimitName) {
    const where = limit.startsWith("member") ? "on the Server page (the server's owner can)"
      : limit.startsWith("monthly") ? "on the Usage page"
      : limit.startsWith("schedule") ? "in the schedule" : "in project settings";
    super(`Run stopped: the ${limit} was reached. Raise it ${where} to continue.`);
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

export type AccountLimits = Omit<typeof accountLimits.$inferSelect, "userId">;

export async function getAccountLimits(db: Db, userId: string): Promise<AccountLimits> {
  const [row] = await db.select().from(accountLimits).where(eq(accountLimits.userId, userId));
  return row ?? { monthlyUsd: null, monthlyTokens: null };
}

export async function saveAccountLimits(db: Db, userId: string, limits: AccountLimits) {
  await db.insert(accountLimits).values({ userId, ...limits })
    .onConflictDoUpdate({ target: accountLimits.userId, set: limits });
}

export type MemberLimits = Omit<typeof memberLimits.$inferSelect, "userId">;

export async function getMemberLimits(db: Db, userId: string): Promise<MemberLimits> {
  const [row] = await db.select().from(memberLimits).where(eq(memberLimits.userId, userId));
  return row ?? { monthlyUsd: null, monthlyTokens: null, maxTasks: null };
}

export async function saveMemberLimits(db: Db, userId: string, limits: MemberLimits) {
  await db.insert(memberLimits).values({ userId, ...limits })
    .onConflictDoUpdate({ target: memberLimits.userId, set: limits });
}

/** Months are calendar months in UTC. */
export const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()));

/** Call before starting a sub-agent. */
export async function countSubagentCall(db: Db, runId: string) {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  const { maxSubagentCalls } = await getLimits(db, run.projectId);
  const updated = await db.update(runs).set({ subagentCalls: sql`${runs.subagentCalls} + 1` })
    .where(and(eq(runs.id, runId), lt(runs.subagentCalls, maxSubagentCalls))).returning();
  if (updated.length === 0) throw new BudgetError("sub-agent call limit");
}

const totals = {
  inputTokens: sql<number>`coalesce(sum(${modelUsage.inputTokens}), 0)`.mapWith(Number),
  outputTokens: sql<number>`coalesce(sum(${modelUsage.outputTokens}), 0)`.mapWith(Number),
  costUsd: sql<number>`coalesce(sum(${modelUsage.costUsd}), 0)`.mapWith(Number),
  calls: count(),
};

/** Token and estimated cost totals, including calls still in flight. */
export async function usageTotals(db: Db, column: "projectId" | "runId", id: string) {
  const [row] = await db.select(totals).from(modelUsage).where(eq(modelUsage[column], id));
  return row;
}

type Call = Target & { projectId: string; runId: string; slot: Slot; inputTokens: number; outputTokens: number;
  /** Who pays when `projectId` is not a project, as for a quick chat. */
  account?: { userId: string; repository: string };
  /** For what is not billed by the token, such as a generated sound. */
  fixedCostUsd?: number;
};

/**
 * Checks every limit and records the call's estimate in one transaction. The user row is locked,
 * so concurrent agents, in this project or another, cannot both spend the same remaining budget.
 */
export async function reserveCall(db: Db, call: Call) {
  return db.transaction(async (tx) => {
    const { account: payer, fixedCostUsd, ...use } = call;
    const [{ userId, repository }] = payer ? [payer] : await tx
      .select({ userId: projects.userId, repository: projects.repository })
      .from(projects).where(eq(projects.id, use.projectId));
    // "no key update" leaves rows that only reference the user free to be inserted.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update");
    const limits = await getLimits(tx, call.projectId);
    const account = await getAccountLimits(tx, userId);
    const member = await getMemberLimits(tx, userId);
    const run = await usageTotals(tx, "runId", call.runId);
    const project = await usageTotals(tx, "projectId", call.projectId);
    const [month] = await tx.select(totals).from(modelUsage)
      .where(and(eq(modelUsage.userId, userId), gte(modelUsage.createdAt, monthStart())));
    const tokens = call.inputTokens + call.outputTokens;
    const costUsd = fixedCostUsd ?? estimateCost(call, call.inputTokens, call.outputTokens);
    const over = (used: typeof run, max: number) => used.inputTokens + used.outputTokens + tokens > max;

    if (run.calls >= limits.maxSteps) throw new BudgetError("model step limit");
    if (account.monthlyTokens !== null && over(month, account.monthlyTokens)) {
      throw new BudgetError("monthly token cap");
    }
    if (member.monthlyTokens !== null && over(month, member.monthlyTokens)) {
      throw new BudgetError("member token budget");
    }
    const [own] = await tx.select({ maxTokens: runs.maxTokens, maxUsd: runs.maxUsd }).from(runs)
      .where(eq(runs.id, call.runId));
    if (own?.maxTokens != null && over(run, own.maxTokens)) throw new BudgetError("schedule token budget");
    if (over(run, limits.runTokens)) throw new BudgetError("run token budget");
    if (over(project, limits.projectTokens)) throw new BudgetError("project token budget");
    if (costUsd !== null) {
      if (account.monthlyUsd !== null && month.costUsd + costUsd > account.monthlyUsd) {
        throw new BudgetError("monthly cost cap");
      }
      if (member.monthlyUsd !== null && month.costUsd + costUsd > member.monthlyUsd) {
        throw new BudgetError("member cost budget");
      }
      if (own?.maxUsd != null && run.costUsd + costUsd > own.maxUsd) throw new BudgetError("schedule cost budget");
      if (limits.runUsd !== null && run.costUsd + costUsd > limits.runUsd) throw new BudgetError("run cost budget");
      if (limits.projectUsd !== null && project.costUsd + costUsd > limits.projectUsd) {
        throw new BudgetError("project cost budget");
      }
    }
    const [row] = await tx.insert(modelUsage).values({ ...use, userId, repository, costUsd })
      .returning({ id: modelUsage.id });
    return row.id;
  });
}

/** Replaces the estimate with what the provider reported. */
export async function settleCall(
  db: Db, id: string, target: Target, inputTokens: number, outputTokens: number, cache?: CacheUse,
) {
  await db.update(modelUsage)
    .set({ inputTokens, outputTokens, costUsd: estimateCost(target, inputTokens, outputTokens, cache) })
    .where(eq(modelUsage.id, id));
}

/** The same, for a generated file, whose price the caller knows. */
export async function settleAsset(db: Db, id: string, inputTokens: number, outputTokens: number, costUsd: number) {
  await db.update(modelUsage).set({ inputTokens, outputTokens, costUsd }).where(eq(modelUsage.id, id));
}

export async function releaseCall(db: Db, id: string) {
  await db.delete(modelUsage).where(eq(modelUsage.id, id));
}
