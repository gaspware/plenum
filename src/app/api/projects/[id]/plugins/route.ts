import { fetchManifest, installPlugin, listPlugins, PluginError, removePlugin, setPluginEnabled } from "@/lib/plugins";
import { parseManifest } from "@/lib/plugins/rules";
import { ownProject } from "@/lib/runs/own-project";

type Context = RouteContext<"/api/projects/[id]/plugins">;

const str = (value: unknown) => (typeof value === "string" ? value : "");

/** Only the owner. `preview` shows what a plugin holds, from a file or an address, and saves nothing. */
export async function POST(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return new Response("Invalid request", { status: 400 });
  const { db, project } = own;
  try {
    const source = str(body.source).trim() || null;
    if (body.preview === true) {
      const content = source ? await fetchManifest(source) : str(body.content);
      return Response.json({ manifest: parseManifest(content), content, source });
    }
    await installPlugin(db, project.id, str(body.content), source);
  } catch (error) {
    if (error instanceof PluginError) return new Response(error.message, { status: 400 });
    throw error;
  }
  return Response.json(await listPlugins(db, project.id));
}

export async function PATCH(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null) as { id?: unknown; enabled?: unknown } | null;
  if (typeof body?.enabled !== "boolean") return new Response("Invalid request", { status: 400 });
  await setPluginEnabled(own.db, own.project.id, str(body.id), body.enabled);
  return Response.json(await listPlugins(own.db, own.project.id));
}

export async function DELETE(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null) as { id?: unknown } | null;
  await removePlugin(own.db, own.project.id, str(body?.id));
  return Response.json(await listPlugins(own.db, own.project.id));
}
