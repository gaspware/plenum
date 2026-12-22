import { recordAudit } from "@/lib/audit";
import { ReauthRequiredError } from "@/lib/auth/tokens";
import { ChangesError, commitAuthor, commitChanges, diffChanges, discardChanges } from "@/lib/changes";
import { github } from "@/lib/github";
import { diffHash, dropReview } from "@/lib/review";
import { dropCheckpoints } from "@/lib/runs/checkpoints";
import { isRunActive } from "@/lib/runs/engine";
import { ownCheckout } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";

type Context = RouteContext<"/api/projects/[id]/changes">;
type Own = NonNullable<Awaited<ReturnType<typeof ownCheckout>>>;

const MAX_MESSAGE = 10_000;

async function handle(request: Request, { params }: Context, action: (own: Own) => Promise<Response>) {
  const own = await ownCheckout((await params).id, request);
  if (!own) return new Response("Not found", { status: 404 });
  try {
    return await action(own);
  } catch (error) {
    if (error instanceof ReauthRequiredError) return new Response(error.message, { status: 401 });
    if (error instanceof ChangesError) return new Response(error.message, { status: 409 });
    throw error;
  }
}

const busy = () => new Response("Wait for the run to finish, or stop it.", { status: 409 });

export function GET(request: Request, context: Context) {
  return handle(request, context, async ({ project }) => {
    const changes = await diffChanges(new Sandboxes(), project);
    return Response.json({ ...changes, hash: diffHash(changes.diff) });
  });
}

export function DELETE(request: Request, context: Context) {
  return handle(request, context, async ({ db, project }) => {
    if (isRunActive(project.workspace)) return busy();
    await discardChanges(new Sandboxes(), project);
    await dropCheckpoints(db, project.id, project.workspace);
    await dropReview(db, project);
    return new Response(null, { status: 204 });
  });
}

export function POST(request: Request, context: Context) {
  return handle(request, context, async ({ db, user, project }) => {
    const body = await request.json().catch(() => null);
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (!message || message.length > MAX_MESSAGE) return new Response("Invalid message", { status: 400 });
    if (isRunActive(project.workspace)) return busy();
    const author = await commitAuthor(db, user.id, github);
    const commit = await commitChanges(new Sandboxes(), project, author, message);
    await dropReview(db, project);
    await recordAudit(db, project, "commit", commit);
    return Response.json({ commit });
  });
}
