import { deleteProject } from "@/lib/projects/delete";
import { ownProject } from "@/lib/runs/own-project";
import { msg } from "@/lib/i18n";

export async function DELETE(request: Request, { params }: RouteContext<"/api/projects/[id]">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  if (body?.confirmed !== true) return new Response("Confirmation required", { status: 400 });
  try {
    await deleteProject(own.db, own.project.id);
  } catch (error) {
    console.error("Project deletion failed:", error instanceof Error ? error.message : error);
    return new Response(msg("Could not remove the sandbox. Try again."), { status: 502 });
  }
  return new Response(null, { status: 204 });
}
