import { and, count, eq, gte, lt, min, sql } from "drizzle-orm";

import type { Db } from "@/db";
import { modelUsage, projects } from "@/db/schema";
import { monthStart } from "@/lib/agents/budget";

export type Totals = {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  calls: number;
  /** Tokens from models without a price, which costUsd leaves out. */
  unpricedTokens: number;
};

export type Group = Totals & { key: string; label: string };
export type Project = Group & { deleted: boolean };
export type Day = Totals & { date: string };

const zero = (): Totals => ({ inputTokens: 0, outputTokens: 0, costUsd: 0, calls: 0, unpricedTokens: 0 });

function add(to: Totals, row: Totals) {
  for (const key of Object.keys(zero()) as (keyof Totals)[]) to[key] += row[key];
}

export const tokensOf = (t: Totals) => t.inputTokens + t.outputTokens;

/** "2026-12" as its first instant in UTC. Anything else, or a later month, is the current one. */
export function parseMonth(value: unknown, now = new Date()) {
  const match = typeof value === "string" && /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  const current = monthStart(now);
  if (!match) return current;
  const start = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1));
  return start > current ? current : start;
}

export const addMonths = (month: Date, by: number) =>
  new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + by));

export async function firstMonth(db: Db, userId: string) {
  const [row] = await db.select({ at: min(modelUsage.createdAt) }).from(modelUsage)
    .where(eq(modelUsage.userId, userId));
  return monthStart(row.at ?? new Date());
}

/** One month of a user's usage: in total, for every day, by project and by model. */
export async function monthUsage(db: Db, userId: string, month: Date) {
  const end = addMonths(month, 1);
  const date = sql<string>`to_char(${modelUsage.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`;
  const rows = await db.select({
    date,
    projectId: modelUsage.projectId,
    repository: modelUsage.repository,
    exists: projects.id,
    provider: modelUsage.provider,
    model: modelUsage.model,
    inputTokens: sql<number>`sum(${modelUsage.inputTokens})`.mapWith(Number),
    outputTokens: sql<number>`sum(${modelUsage.outputTokens})`.mapWith(Number),
    costUsd: sql<number>`coalesce(sum(${modelUsage.costUsd}), 0)`.mapWith(Number),
    calls: count(),
    unpricedTokens: sql<number>`coalesce(sum(${modelUsage.inputTokens} + ${modelUsage.outputTokens})
      filter (where ${modelUsage.costUsd} is null), 0)`.mapWith(Number),
  }).from(modelUsage)
    .leftJoin(projects, eq(projects.id, modelUsage.projectId))
    .where(and(eq(modelUsage.userId, userId), gte(modelUsage.createdAt, month), lt(modelUsage.createdAt, end)))
    .groupBy(date, modelUsage.projectId, modelUsage.repository, projects.id, modelUsage.provider, modelUsage.model);

  const total = zero();
  const days: Day[] = [];
  for (let at = month.getTime(); at < end.getTime(); at += 86_400_000) {
    days.push({ date: new Date(at).toISOString().slice(0, 10), ...zero() });
  }
  const byProject = new Map<string, Project>();
  const byModel = new Map<string, Group>();
  for (const row of rows) {
    add(total, row);
    add(days.find((d) => d.date === row.date)!, row);
    const project = byProject.get(row.projectId)
      ?? { key: row.projectId, label: row.repository, deleted: row.exists === null, ...zero() };
    add(project, row);
    byProject.set(project.key, project);
    const key = `${row.provider}/${row.model}`;
    const model = byModel.get(key) ?? { key, label: key, ...zero() };
    add(model, row);
    byModel.set(key, model);
  }
  const largest = (a: Totals, b: Totals) => b.costUsd - a.costUsd || tokensOf(b) - tokensOf(a);
  return { total, days, projects: [...byProject.values()].sort(largest), models: [...byModel.values()].sort(largest) };
}
