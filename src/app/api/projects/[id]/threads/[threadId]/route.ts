import { ownProject } from "@/lib/runs/own-project";
import { findConversation } from "@/lib/runs/engine";
import { stopThread, tellThread } from "@/lib/runs/threads";
import { redact } from "@/lib/agents/redact";
import { projectEnv } from "@/lib/variables";
import { msg } from "@/lib/i18n";

/** Stops a working thread, or passes it a message for its next step. */
export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/threads/[threadId]">) {
  const { id, threadId } = await params;
  const own = await ownProject(id, "editor");
  const body = await request.json().catch(() => null);
  const conversationId = typeof body?.conversationId === "string" ? body.conversationId : "";
  if (!own || !(await findConversation(own.db, own.project.id, conversationId))) {
    return new Response("Not found", { status: 404 });
  }
  const gone = () => new Response(msg("The thread is no longer working."), { status: 409 });
  if (body?.stop === true) return stopThread(conversationId, threadId) ? new Response(null, { status: 204 }) : gone();
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 10_000) return new Response("Invalid message", { status: 400 });
  const { scrub } = await projectEnv(own.db, own.project.id);
  return tellThread(conversationId, threadId, redact(scrub(message))) ? new Response(null, { status: 204 }) : gone();
}
