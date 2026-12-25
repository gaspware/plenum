import { importClaudeProject, deleteDocuments, ZipError } from "@/lib/claude-project";
import { MAX_UPLOAD } from "@/lib/claude-project/rules";
import { ownProject } from "@/lib/runs/own-project";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/claude-import">;

export async function POST(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const tooBig = () => new Response(msg("Upload at most 7 MB at a time."), { status: 413 });
  if (Number(request.headers.get("content-length")) > MAX_UPLOAD + 100_000) return tooBig();
  const form = await request.formData().catch(() => null);
  const files = form?.getAll("files").filter((f): f is File => typeof f !== "string") ?? [];
  if (!files.length) return new Response(msg("Choose a file."), { status: 400 });
  if (files.reduce((sum, f) => sum + f.size, 0) > MAX_UPLOAD) return tooBig();
  const uploads = await Promise.all(files.map(async (f) => ({ name: f.name, data: Buffer.from(await f.arrayBuffer()) })));
  try {
    return Response.json(await importClaudeProject(own.db, own.project.id, uploads, String(form!.get("project") ?? "")));
  } catch (error) {
    if (error instanceof ZipError) return new Response(error.message, { status: 400 });
    throw error;
  }
}

/** Removes everything imported. */
export async function DELETE(_request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  await deleteDocuments(own.db, own.project.id);
  return Response.json([]);
}
