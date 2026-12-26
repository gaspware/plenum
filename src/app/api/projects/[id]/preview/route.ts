import { previewConfig } from "@/lib/preview/config";
import {
  isExpo, MAX_PREVIEW_COMMAND, previewStatus, startPreview, stopPreview, suggestPreview, validPort,
} from "@/lib/preview/process";
import { ownCheckout } from "@/lib/runs/own-project";
import { projectEnv } from "@/lib/variables";
import { Sandboxes } from "@/sandbox";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/preview">;

const failed = (error: unknown) => {
  console.error("Preview:", error instanceof Error ? error.message : error);
  return new Response(msg("The sandbox is not available."), { status: 502 });
};

export async function GET(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const config = previewConfig();
  if ("problem" in config) return Response.json({ problem: config.problem });
  const { id, workspace, previewCommand: command, previewPort: port } = own.project;
  try {
    const sandbox = new Sandboxes();
    const saved = command && port ? { command, port } : null;
    const status = saved ? await previewStatus(sandbox, workspace, saved.port) : { state: "stopped" as const, log: "" };
    if (status.log) status.log = (await projectEnv(own.db, id)).scrub(status.log);
    const shown = saved ?? (await suggestPreview(sandbox, workspace));
    return Response.json({ origin: config.origin, ...status, ...shown, expo: !!shown && isExpo(shown.command) });
  } catch (error) {
    return failed(error);
  }
}

export async function POST(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  try {
    if (body?.action === "stop") {
      await stopPreview(new Sandboxes(), own.project.workspace);
    } else if (body?.action === "start") {
      const command = typeof body.command === "string" ? body.command.trim() : "";
      if (!command || command.length > MAX_PREVIEW_COMMAND) return new Response(msg("Enter a command."), { status: 400 });
      if (!validPort(body.port)) return new Response(msg("The port must be between 1024 and 65535."), { status: 400 });
      const { env } = await projectEnv(own.db, own.project.id);
      await startPreview(own.db, new Sandboxes(), own.project, command, body.port, env);
    } else {
      return new Response("Invalid action", { status: 400 });
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    return failed(error);
  }
}
