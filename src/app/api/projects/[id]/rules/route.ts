import { answerRule, RuleError, waitingRule } from "@/lib/learned-rules";
import { ownCheckout } from "@/lib/runs/own-project";

type Context = RouteContext<"/api/projects/[id]/rules">;

/** The owner only: a rule changes the project's instructions. */
export async function GET(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request, "owner");
  if (!own) return new Response("Not found", { status: 404 });
  return Response.json({ rule: await waitingRule(own.db, own.project.id) });
}

export async function POST(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request, "owner");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const text = typeof body?.text === "string" ? body.text : null;
  if (typeof body?.id !== "string" || (body.accept === true && text === null)) {
    return new Response("Invalid request", { status: 400 });
  }
  try {
    await answerRule(own.db, own.project.id, body.id, body.accept === true ? text : null);
  } catch (error) {
    if (error instanceof RuleError) return new Response(error.message, { status: 409 });
    throw error;
  }
  return new Response(null, { status: 204 });
}
