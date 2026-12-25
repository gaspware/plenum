import { kickBoard } from "@/lib/board/runner";
import { clearChat, CoordinatorError, getChat, sendMessage } from "@/lib/coordinator";
import { ownProject } from "@/lib/runs/own-project";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/coordinator">;

const notFound = () => new Response("Not found", { status: 404 });

export async function GET(_request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  return own ? Response.json(await getChat(own.db, own.project.id)) : notFound();
}

export async function POST(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return notFound();
  const body = await request.json().catch(() => null);
  if (typeof body?.text !== "string") return new Response(msg("Write a message."), { status: 400 });
  try {
    // Not tied to the request: a closed tab must not cut off an answer that is starting tasks.
    await sendMessage(own.db, own.project, body.text, { openPullRequest: body.openPullRequest === true });
  } catch (error) {
    const known = error instanceof Error
      && (error instanceof CoordinatorError || ["BudgetError", "ProviderError", "MissingKeyError"].includes(error.name));
    if (!known) throw error;
    return new Response((error as Error).message, { status: 400 });
  } finally {
    kickBoard();
  }
  return Response.json(await getChat(own.db, own.project.id));
}

export async function DELETE(_request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return notFound();
  await clearChat(own.db, own.project.id);
  return Response.json(await getChat(own.db, own.project.id));
}
