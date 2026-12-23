/** A project's plans. Finished ones stay, as the record of what was built. */
import { and, desc, eq } from "drizzle-orm";

import type { Db } from "@/db";
import { plans } from "@/db/schema";

import { MAX_PLAN_CHARS, MAX_PLAN_TITLE, planSteps, type PlanStatus } from "./rules";

export const listPlans = (db: Db, projectId: string) =>
  db.select().from(plans).where(eq(plans.projectId, projectId)).orderBy(desc(plans.createdAt));

const own = (projectId: string, id: string) => and(eq(plans.projectId, projectId), eq(plans.id, id));

export async function findPlan(db: Db, projectId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const [plan] = await db.select().from(plans).where(own(projectId, id));
  return plan;
}

export async function createPlan(
  db: Db, projectId: string, conversationId: string, title: string, content: string,
) {
  const [plan] = await db.insert(plans)
    .values({ projectId, conversationId, title: title.trim().slice(0, MAX_PLAN_TITLE), content }).returning();
  return plan;
}

export async function updatePlan(
  db: Db, projectId: string, id: string,
  change: { title?: string; content?: string; status?: PlanStatus; doneSteps?: number[] },
) {
  const [plan] = await db.update(plans).set({
    ...change,
    title: change.title?.slice(0, MAX_PLAN_TITLE),
    content: change.content?.slice(0, MAX_PLAN_CHARS),
    ...(change.status === "done" && { builtAt: new Date() }),
  }).where(own(projectId, id)).returning();
  return plan;
}

export async function tickSteps(db: Db, projectId: string, id: string, steps: number[]) {
  const plan = await findPlan(db, projectId, id);
  if (!plan) return;
  const known = new Set(planSteps(plan.content).map((s) => s.number));
  const doneSteps = [...new Set([...plan.doneSteps, ...steps.filter((n) => known.has(n))])].sort((a, b) => a - b);
  return updatePlan(db, projectId, id, { doneSteps });
}

/** After the run that built it: done only if it ran to the end and every step was ticked. */
export async function closeBuild(db: Db, projectId: string, id: string, finished: boolean) {
  const plan = await findPlan(db, projectId, id);
  if (!plan || plan.status !== "building") return;
  const complete = finished && planSteps(plan.content).every((s) => plan.doneSteps.includes(s.number));
  await updatePlan(db, projectId, id, { status: complete ? "done" : "approved" });
}
