import { ownProject } from "@/lib/runs/own-project";
import { stopRun } from "@/lib/runs/engine";

export async function POST(_request: Request, { params }: RouteContext<"/api/projects/[id]/stop">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  return Response.json({ stopped: stopRun(own.project.id) });
}
