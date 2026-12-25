import { formatFile } from "@/lib/files/format";
import { ownCheckout } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { SandboxLimitError } from "@/sandbox/limit";
import { msg } from "@/lib/i18n";

const MAX_TEXT = 2 * 1024 * 1024;

/** Returns the given text of a file, formatted. */
export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/format">) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const { path, content } = (await request.json().catch(() => null)) ?? {};
  if (typeof path !== "string" || !path || typeof content !== "string" || content.length > MAX_TEXT) {
    return new Response("Invalid request", { status: 400 });
  }
  const sandbox = new Sandboxes();
  const checkout = own.project.workspace;
  try {
    await sandbox.ensure(checkout);
    return Response.json({ content: await formatFile(sandbox, checkout, path, content) });
  } catch (error) {
    const status = error instanceof SandboxLimitError ? 503 : 400;
    return new Response(error instanceof Error ? error.message : msg("Could not format"), { status });
  }
}
