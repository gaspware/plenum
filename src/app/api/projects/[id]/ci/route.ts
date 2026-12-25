import { listFailures } from "@/lib/ci/failures";
import { ownProject } from "@/lib/runs/own-project";

export async function GET(_request: Request, { params }: RouteContext<"/api/projects/[id]/ci">) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  return Response.json(await listFailures(own.db, own.project.id));
}
