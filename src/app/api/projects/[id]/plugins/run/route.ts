import { listPlugins, runPluginCommand } from "@/lib/plugins";
import { ownCheckout, ownProject } from "@/lib/runs/own-project";
import { projectEnv } from "@/lib/variables";
import { Sandboxes } from "@/sandbox";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/plugins/run">;

/** The buttons of the enabled plugins, for those who may run things in the project. */
export async function GET(_request: Request, { params }: Context) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const enabled = (await listPlugins(own.db, own.project.id)).filter((p) => p.enabled);
  return Response.json(enabled.flatMap(({ id, manifest }) =>
    manifest.buttons.map(({ label, prompt }) => ({ id, plugin: manifest.name, label, prompt }))));
}

/** Runs a button's command in the task's checkout. The command comes from the server, never from the request. */
export async function POST(request: Request, { params }: Context) {
  const { id: projectId } = await params;
  const own = await ownCheckout(projectId, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null) as { id?: unknown; label?: unknown } | null;
  const plugin = (await listPlugins(own.db, projectId)).find((p) => p.enabled && p.id === body?.id);
  const command = plugin?.manifest.buttons.find((b) => b.label === body?.label)?.command;
  if (!command) return new Response(msg("That button is no longer there."), { status: 404 });
  try {
    const sandbox = new Sandboxes();
    await sandbox.ensure(own.project.workspace);
    const { scrub } = await projectEnv(own.db, projectId);
    return Response.json(await runPluginCommand(
      { sandbox, checkout: own.project.workspace, signal: request.signal, scrub }, command,
    ));
  } catch (error) {
    console.error("Plugin button:", error instanceof Error ? error.message : error);
    return new Response(msg("The sandbox is not available."), { status: 502 });
  }
}
