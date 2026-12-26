import { RunActiveError } from "@/lib/runs/engine";
import { ownProject } from "@/lib/runs/own-project";
import { deleteTask, listTasks, renameTask } from "@/lib/tasks";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/tasks">;

export async function GET(_request: Request, { params }: Context) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  return Response.json(await listTasks(own.db, own.project));
}

export async function PATCH(request: Request, { params }: Context) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const title = typeof body?.title === "string" ? body.title.replace(/\s+/g, " ").trim() : "";
  if (!title) return new Response(msg("Enter a name."), { status: 400 });
  if (typeof body.conversation !== "string" || !/^[0-9a-f-]{36}$/i.test(body.conversation)) {
    return new Response("Not found", { status: 404 });
  }
  const renamed = await renameTask(own.db, own.project.id, body.conversation, title);
  return new Response(null, { status: renamed ? 204 : 404 });
}

export async function DELETE(request: Request, { params }: Context) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const id = new URL(request.url).searchParams.get("conversation") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  try {
    const deleted = await deleteTask(own.db, own.project.id, id);
    return new Response(null, { status: deleted ? 204 : 404 });
  } catch (error) {
    if (error instanceof RunActiveError) return new Response(error.message, { status: 409 });
    console.error("Could not delete the task:", error);
    return new Response(msg("Could not delete the task. Try again."), { status: 502 });
  }
}
