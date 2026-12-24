import { ownProject } from "@/lib/runs/own-project";
import { enqueue, QueueFullError } from "@/lib/runs/queue";
import { parseMessage } from "@/lib/runs/request";

/** A message for a busy project: `steer` for the running run, `next` for one of its own. */
export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/queue">) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const input = await parseMessage(own.db, own.project.id, own.project.userId, body);
  if (input instanceof Response) return input;
  try {
    const conversationId = await enqueue(
      { db: own.db }, own.project.id, { ...input, kind: body.kind === "steer" ? "steer" : "next" },
    );
    return Response.json({ conversationId }, { status: 202 });
  } catch (error) {
    if (error instanceof QueueFullError) return new Response(error.message, { status: 429 });
    throw error;
  }
}
