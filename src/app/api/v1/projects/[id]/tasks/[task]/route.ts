import { apiProject, notFound } from "@/lib/api-v1";
import { findConversation, stopRun } from "@/lib/runs/engine";
import { transcript } from "@/lib/runs/conversations";

type Context = RouteContext<"/api/v1/projects/[id]/tasks/[task]">;

/** The task's events after `?after=`, and the status of its last run. */
export async function GET(request: Request, { params }: Context) {
  const { id, task } = await params;
  const found = await apiProject(request, id, "viewer");
  if (found instanceof Response) return found;
  const conversation = await findConversation(found.db, found.project.id, task);
  if (!conversation) return notFound();
  const events = await transcript(found.db, conversation.id);
  const status = events.findLast((event) => event.type === "status")?.status ?? null;
  const after = Number(new URL(request.url).searchParams.get("after")) || 0;
  return Response.json({ id: conversation.id, title: conversation.title, status, events: events.filter((e) => e.id > after) });
}

/** Stops the run in the task's checkout. */
export async function DELETE(request: Request, { params }: Context) {
  const { id, task } = await params;
  const found = await apiProject(request, id, "editor");
  if (found instanceof Response) return found;
  const conversation = await findConversation(found.db, found.project.id, task);
  if (!conversation) return notFound();
  return Response.json({ stopped: stopRun(conversation.workspaceId ?? found.project.id) });
}
