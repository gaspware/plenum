import { listFiles } from "@/lib/files";
import { ownCheckout } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { SandboxLimitError } from "@/sandbox/limit";

export async function GET(request: Request, { params }: RouteContext<"/api/projects/[id]/files">) {
  const own = await ownCheckout((await params).id, request);
  if (!own) return new Response("Not found", { status: 404 });
  const sandbox = new Sandboxes();
  try {
    await sandbox.ensure(own.project.workspace);
    return Response.json(await listFiles(sandbox, own.project.workspace));
  } catch (error) {
    if (error instanceof SandboxLimitError) return new Response(error.message, { status: 503 });
    console.error("Could not list files:", error);
    return new Response("Could not list the files.", { status: 500 });
  }
}
