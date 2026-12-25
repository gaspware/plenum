import { handleImport } from "@/lib/import";
import { ownCheckout } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";

export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/import">) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  return handleImport(request, new Sandboxes(), own.project.workspace);
}
