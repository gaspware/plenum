import { committedContent, gitStatus } from "@/lib/files/git";
import { ownCheckout } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { SandboxLimitError } from "@/sandbox/limit";

/** The changed files; with `original`, that file as last committed. */
export async function GET(request: Request, { params }: RouteContext<"/api/projects/[id]/git">) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const original = new URL(request.url).searchParams.get("original");
  const sandbox = new Sandboxes();
  const checkout = own.project.workspace;
  try {
    await sandbox.ensure(checkout);
    return Response.json(original
      ? { content: await committedContent(sandbox, checkout, original) }
      : await gitStatus(sandbox, checkout));
  } catch (error) {
    const status = error instanceof SandboxLimitError ? 503 : 400;
    return new Response(error instanceof Error ? error.message : "Git failed", { status });
  }
}
