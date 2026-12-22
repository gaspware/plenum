import { openFile } from "@/lib/files";
import { ownProject } from "@/lib/runs/own-project";
import { ConflictError, fileVersion, Sandboxes } from "@/sandbox";

type Context = RouteContext<"/api/projects/[id]/file">;

const failed = (error: unknown) =>
  new Response(error instanceof Error ? error.message : "Request failed", {
    status: error instanceof ConflictError ? 409 : 400,
  });

export async function GET(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const path = new URL(request.url).searchParams.get("path");
  if (!path) return new Response("Missing path", { status: 400 });
  const sandbox = new Sandboxes();
  try {
    await sandbox.ensure(own.project.id);
    return Response.json(await openFile(sandbox, own.project.id, path));
  } catch (error) {
    return failed(error);
  }
}

/** Without `version`, overwrites whatever is there. */
export async function PUT(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const { path, content, version } = body ?? {};
  if (typeof path !== "string" || !path || typeof content !== "string") {
    return new Response("Invalid request", { status: 400 });
  }
  const sandbox = new Sandboxes();
  try {
    await sandbox.ensure(own.project.id);
    await sandbox.writeFile(own.project.id, path, content, typeof version === "string" ? version : undefined);
    return Response.json({ version: fileVersion(Buffer.from(content)) });
  } catch (error) {
    return failed(error);
  }
}
