import { ownProject } from "@/lib/runs/own-project";
import { takeQueued } from "@/lib/runs/followups";
import { sendQueued } from "@/lib/runs/queue";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/queue/[item]">;

const gone = () => new Response(msg("That message was already sent or removed."), { status: 409 });

/** Sends a waiting message as soon as possible. */
export async function POST(_request: Request, { params }: Context) {
  const { id, item } = await params;
  const own = await ownProject(id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  return (await sendQueued({ db: own.db }, own.project.id, item)) ? new Response(null, { status: 204 }) : gone();
}

export async function DELETE(_request: Request, { params }: Context) {
  const { id, item } = await params;
  const own = await ownProject(id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  return (await takeQueued(own.db, own.project.id, item)) ? new Response(null, { status: 204 }) : gone();
}
