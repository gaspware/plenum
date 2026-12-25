import { ChangesError } from "@/lib/changes";
import { branchConversation } from "@/lib/runs/branch";
import { ownProject } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";

export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/branch">) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  if (!/^[0-9a-f-]{36}$/i.test(body?.conversationId) || !Number.isInteger(body?.eventId)) {
    return new Response("Invalid message", { status: 400 });
  }
  try {
    return Response.json(
      await branchConversation(
        own.db, new Sandboxes(), own.project, body.conversationId, body.eventId, undefined, body.step === true,
      ),
    );
  } catch (error) {
    if (error instanceof ChangesError) return new Response(error.message, { status: 409 });
    throw error;
  }
}
