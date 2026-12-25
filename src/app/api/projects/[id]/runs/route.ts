import { findPlan } from "@/lib/plans";
import { ownProject } from "@/lib/runs/own-project";
import { TerminalProjectError, RunActiveError, startRun } from "@/lib/runs/engine";
import { parseMessage } from "@/lib/runs/request";
import { msg } from "@/lib/i18n";

export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/runs">) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  let planId: string | undefined;
  if (typeof body?.planId === "string") {
    const plan = await findPlan(own.db, own.project.id, body.planId);
    if (!plan || plan.status === "building") return new Response(msg("That plan cannot be built now."), { status: 409 });
    planId = plan.id;
    body.message = `Implement the approved plan "${plan.title}":\n\n${plan.content}`;
    body.mode = "implement";
    body.conversationId = plan.conversationId ?? body.conversationId;
  }
  const input = await parseMessage(own.db, own.project.id, own.project.userId, body);
  if (input instanceof Response) return input;
  try {
    const run = await startRun({ db: own.db }, { projectId: own.project.id, userId: own.project.userId, ...input, planId });
    return Response.json({ runId: run.runId, conversationId: run.conversationId }, { status: 202 });
  } catch (error) {
    if (error instanceof RunActiveError || error instanceof TerminalProjectError) return new Response(error.message, { status: 409 });
    throw error;
  }
}
