/**
 * What building a plan is likely to cost: tokens per step from the project's earlier builds, or a
 * rough default, priced at the models it would use now. Server only.
 */
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";

import type { Db } from "@/db";
import { modelUsage, plans, runs } from "@/db/schema";
import { getLimits } from "@/lib/agents/budget";
import { estimateCost, SLOTS, type Slot, type Target } from "@/lib/agents/models";
import { getAgentSlots } from "@/lib/agents/slots";

import { planSteps } from "./rules";
import type { Estimate } from "./rules";

type Tokens = Record<Slot, { input: number; output: number }>;

/** A guess per step, used until the project has built a plan. */
export const DEFAULT_PER_STEP: Tokens = {
  orchestrator: { input: 25_000, output: 1_000 },
  scout: { input: 10_000, output: 500 },
  builder: { input: 60_000, output: 4_000 },
  reviewer: { input: 12_000, output: 800 },
};
/** Most input of an agent's later steps is read from the provider's cache. */
const CACHED = 0.6;
const PAST = 10;

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const stepsOf = (content: string) => Math.max(1, planSteps(content).length);

/** Tokens per step of the finished builds, and what they paid against the list price. */
async function history(db: Db, projectId: string) {
  const built = await db.select({ id: runs.id, content: plans.content }).from(runs)
    .innerJoin(plans, eq(plans.id, runs.planId))
    .where(and(eq(runs.projectId, projectId), eq(runs.status, "done"), isNotNull(runs.planId)))
    .orderBy(desc(runs.createdAt)).limit(PAST);
  if (!built.length) return null;
  const usage = await db.select().from(modelUsage).where(inArray(modelUsage.runId, built.map((run) => run.id)));
  const counted = built.filter((run) => usage.some((u) => u.runId === run.id));
  if (!counted.length) return null;
  let paid = 0;
  let listed = 0;
  for (const u of usage) {
    const list = estimateCost({ provider: u.provider as Target["provider"], model: u.model }, u.inputTokens, u.outputTokens);
    if (list === null || u.costUsd === null) continue;
    paid += u.costUsd;
    listed += list;
  }
  const perStep = Object.fromEntries(SLOTS.map((slot) => {
    const of = (key: "inputTokens" | "outputTokens") => median(counted.map((run) =>
      usage.filter((u) => u.runId === run.id && u.slot === slot).reduce((sum, u) => sum + u[key], 0) / stepsOf(run.content)));
    return [slot, { input: of("inputTokens"), output: of("outputTokens") }];
  })) as Tokens;
  return { builds: counted.length, perStep, discount: listed ? paid / listed : null };
}

export async function estimatePlan(db: Db, projectId: string, userId: string, content: string): Promise<Estimate> {
  const past = await history(db, projectId);
  const perStep = past?.perStep ?? DEFAULT_PER_STEP;
  const steps = stepsOf(content);
  const agents = await getAgentSlots(db, projectId, userId);
  let tokens = 0;
  let usd = 0;
  let unpriced = false;
  for (const agent of agents) {
    const input = perStep[agent.slot].input * steps;
    const output = perStep[agent.slot].output * steps;
    tokens += input + output;
    if (!input && !output) continue;
    // History's discount already covers caching.
    const cache = past?.discount ? {} : { cacheReadTokens: input * CACHED };
    const cost = estimateCost(agent, input, output, cache);
    if (cost === null) unpriced = true;
    else usd += cost * (past?.discount ?? 1);
  }
  // Wider while there is little to go by.
  const [low, high] = past && past.builds >= 3 ? [0.7, 1.5] : [0.5, 2];
  const limits = await getLimits(db, projectId);
  return {
    builds: past?.builds ?? 0,
    tokens: [Math.round(tokens * low), Math.round(tokens * high)],
    usd: unpriced ? null : [usd * low, usd * high],
    overBudget: tokens * high > limits.runTokens || (!unpriced && limits.runUsd !== null && usd * high > limits.runUsd),
  };
}
