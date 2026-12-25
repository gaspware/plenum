import { findPlan, updatePlan } from "@/lib/plans";
import { estimatePlan } from "@/lib/plans/estimate";
import { MAX_PLAN_CHARS, PLAN_STATUSES } from "@/lib/plans/rules";
import { ownProject } from "@/lib/runs/own-project";
import { msg } from "@/lib/i18n";

/** What building the plan is likely to cost. */
export async function GET(_request: Request, { params }: RouteContext<"/api/projects/[id]/plans/[planId]">) {
  const { id, planId } = await params;
  const own = await ownProject(id, "editor");
  const plan = own && await findPlan(own.db, own.project.id, planId);
  if (!own || !plan) return new Response("Not found", { status: 404 });
  return Response.json(await estimatePlan(own.db, own.project.id, own.user.id, plan.content));
}

/** Edits a plan, or approves, drops or closes it. `building` is set only by the run that builds it. */
export async function PATCH(request: Request, { params }: RouteContext<"/api/projects/[id]/plans/[planId]">) {
  const { id, planId } = await params;
  const own = await ownProject(id, "editor");
  const plan = own && await findPlan(own.db, own.project.id, planId);
  if (!own || !plan) return new Response("Not found", { status: 404 });
  if (plan.status === "building") return new Response(msg("The plan is being built."), { status: 409 });
  const body = await request.json().catch(() => null);
  const content = typeof body?.content === "string" && body.content.trim() ? body.content : undefined;
  if (content && content.length > MAX_PLAN_CHARS) return new Response(msg("The plan is too long."), { status: 400 });
  const status = PLAN_STATUSES.find((s) => s === body?.status && s !== "building");
  if (!content && !status) return new Response(msg("Nothing to change"), { status: 400 });
  return Response.json(await updatePlan(own.db, own.project.id, plan.id, { content, status }));
}
