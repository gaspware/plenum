import { listFiles } from "@/lib/files";
import { ownProject } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";

export async function GET(_: Request, { params }: RouteContext<"/api/projects/[id]/files">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const sandbox = new Sandboxes();
  try {
    await sandbox.ensure(own.project.id);
    return Response.json(await listFiles(sandbox, own.project.id));
  } catch (error) {
    console.error("Could not list files:", error);
    return new Response("Could not list the files.", { status: 500 });
  }
}
