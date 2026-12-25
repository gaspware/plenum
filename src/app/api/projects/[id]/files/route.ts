import { listFiles } from "@/lib/files";
import { ownCheckout } from "@/lib/runs/own-project";
import { ConflictError, Sandboxes, type TreeOp } from "@/sandbox";
import { SandboxLimitError } from "@/sandbox/limit";
import { msg } from "@/lib/i18n";

export async function GET(request: Request, { params }: RouteContext<"/api/projects/[id]/files">) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const sandbox = new Sandboxes();
  try {
    await sandbox.ensure(own.project.workspace);
    return Response.json(await listFiles(sandbox, own.project.workspace));
  } catch (error) {
    if (error instanceof SandboxLimitError) return new Response(error.message, { status: 503 });
    console.error("Could not list files:", error);
    return new Response(msg("Could not list the files."), { status: 500 });
  }
}

const OPS = new Set(["create", "mkdir", "rename", "delete"]);

/** `{ op, path, to? }`: creates, renames or deletes a file or folder. */
export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/files">) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const { op, path, to } = body ?? {};
  const named = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 4096;
  if (!OPS.has(op) || !named(path) || (op === "rename" && !named(to))) {
    return new Response("Invalid request", { status: 400 });
  }
  const sandbox = new Sandboxes();
  try {
    await sandbox.ensure(own.project.workspace);
    await sandbox.changeTree(own.project.workspace, { op, path, to } as TreeOp);
    return new Response(null, { status: 204 });
  } catch (error) {
    return new Response(error instanceof Error ? error.message : "Request failed", {
      status: error instanceof ConflictError ? 409 : 400,
    });
  }
}
