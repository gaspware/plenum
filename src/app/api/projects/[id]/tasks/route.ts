import { RunActiveError } from "@/lib/runs/engine";
import { ownProject } from "@/lib/runs/own-project";
import { deleteTask, listTasks } from "@/lib/tasks";

type Context = RouteContext<"/api/projects/[id]/tasks">;

export async function GET(_request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  return Response.json(await listTasks(own.db, own.project));
}

export async function DELETE(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const id = new URL(request.url).searchParams.get("conversation") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  try {
    const deleted = await deleteTask(own.db, own.project.id, id);
    return new Response(null, { status: deleted ? 204 : 404 });
  } catch (error) {
    if (error instanceof RunActiveError) return new Response(error.message, { status: 409 });
    console.error("Could not delete the task:", error);
    return new Response("Could not delete the task. Try again.", { status: 502 });
  }
}
