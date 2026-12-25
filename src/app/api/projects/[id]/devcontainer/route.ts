import { runSetup } from "@/lib/devcontainer";
import { ownProject } from "@/lib/runs/own-project";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/devcontainer">;

export async function GET(_: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  return Response.json(own.project.devSetup);
}

/** Runs the setup again in the project's first checkout. */
export async function POST(_: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const last = own.project.devSetup;
  // A restart can leave "running" behind, so it only counts for a while.
  if (last?.state === "running" && Date.now() - Date.parse(last.at) < 40 * 60_000) {
    return new Response(msg("The setup is already running."), { status: 409 });
  }
  void runSetup(own.db, own.project.id);
  return new Response(null, { status: 202 });
}
