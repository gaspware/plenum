import { moveProject } from "@/lib/runners/move";
import { RunActiveError } from "@/lib/runs/engine";
import { ownProject } from "@/lib/runs/own-project";
import { RunnerError } from "@/sandbox/placement";
import { msg } from "@/lib/i18n";

/** `{ runnerId }`: where the project's sandboxes run, null for the server. */
export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/computer">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const runnerId = (await request.json().catch(() => null))?.runnerId;
  if (runnerId !== null && !/^[0-9a-f-]{36}$/i.test(runnerId)) return new Response("Invalid request", { status: 400 });
  try {
    await moveProject(own.db, own.project, runnerId);
  } catch (error) {
    if (error instanceof RunnerError || error instanceof RunActiveError) return new Response(error.message, { status: 409 });
    console.error("Could not move the project:", (error as Error).message);
    return new Response(msg("Could not set up the project there."), { status: 500 });
  }
  return new Response(null, { status: 204 });
}
