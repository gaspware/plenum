import { ownProject } from "@/lib/runs/own-project";
import { findConversation, stopRun } from "@/lib/runs/engine";

/** Stops the run in the conversation's checkout. */
export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/stop">) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const id = new URL(request.url).searchParams.get("conversation");
  const conversation = id ? await findConversation(own.db, own.project.id, id) : null;
  if (id && !conversation) return new Response("Not found", { status: 404 });
  return Response.json({ stopped: stopRun(conversation?.workspaceId ?? own.project.id) });
}
