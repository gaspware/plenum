import { KindError, setProjectKind } from "@/lib/projects/kind";
import { ownProject } from "@/lib/runs/own-project";

/** `{ kind }`: switches between a Plenum and a Claude Code project. */
export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/kind">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const kind = (await request.json().catch(() => null))?.kind;
  if (kind !== "claude" && kind !== "plenum") return new Response("Invalid request", { status: 400 });
  try {
    await setProjectKind(own.db, own.project.id, kind);
  } catch (error) {
    if (error instanceof KindError) return new Response(error.message, { status: 409 });
    throw error;
  }
  return new Response(null, { status: 204 });
}
