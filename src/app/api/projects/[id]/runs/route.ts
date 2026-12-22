import { ownProject } from "@/lib/runs/own-project";
import { RunActiveError, startRun } from "@/lib/runs/engine";
import { parseMessage } from "@/lib/runs/request";

export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/runs">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const input = await parseMessage(own.db, own.project.id, own.user.id, await request.json().catch(() => null));
  if (input instanceof Response) return input;
  try {
    const run = await startRun({ db: own.db }, { projectId: own.project.id, userId: own.user.id, ...input });
    return Response.json({ runId: run.runId, conversationId: run.conversationId }, { status: 202 });
  } catch (error) {
    if (error instanceof RunActiveError) return new Response(error.message, { status: 409 });
    throw error;
  }
}
