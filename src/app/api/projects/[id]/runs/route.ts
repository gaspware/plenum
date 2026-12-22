import { ownProject } from "@/lib/runs/own-project";
import { RunActiveError, startRun } from "@/lib/runs/engine";

const MAX_MESSAGE = 50_000;

export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/runs">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message || message.length > MAX_MESSAGE) return new Response("Invalid message", { status: 400 });
  const mode = body.mode ?? "implement";
  if (mode !== "plan" && mode !== "implement") return new Response("Invalid mode", { status: 400 });
  const conversationId = typeof body.conversationId === "string" ? body.conversationId : undefined;
  try {
    const run = await startRun(
      { db: own.db },
      { projectId: own.project.id, userId: own.user.id, conversationId, message, mode },
    );
    return Response.json({ runId: run.runId, conversationId: run.conversationId }, { status: 202 });
  } catch (error) {
    if (error instanceof RunActiveError) return new Response(error.message, { status: 409 });
    throw error;
  }
}
