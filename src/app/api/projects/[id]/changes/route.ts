import { recordAudit } from "@/lib/audit";
import { ReauthRequiredError } from "@/lib/auth/tokens";
import { ChangesError, commitAuthor, commitChanges, diffChanges, discardChanges } from "@/lib/changes";
import { github } from "@/lib/github";
import { diffHash, dropReview } from "@/lib/review";
import { dropCheckpoints, undoState } from "@/lib/runs/checkpoints";
import { isRunActive } from "@/lib/runs/engine";
import { ownCheckout } from "@/lib/runs/own-project";
import { markDropped } from "@/lib/scorecard";
import { Sandboxes } from "@/sandbox";

type Context = RouteContext<"/api/projects/[id]/changes">;
type Own = NonNullable<Awaited<ReturnType<typeof ownCheckout>>>;

const MAX_MESSAGE = 10_000;

async function handle(request: Request, { params }: Context, action: (own: Own) => Promise<Response>) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  try {
    return await action(own);
  } catch (error) {
    if (error instanceof ReauthRequiredError) return new Response(error.message, { status: 401 });
    if (error instanceof ChangesError) return new Response(error.message, { status: 409 });
    throw error;
  }
}

/** The `paths` of a request body; undefined means all files. */
function paths(body: { paths?: unknown } | null) {
  const list = body?.paths;
  return Array.isArray(list) && list.length && list.every((path) => typeof path === "string") ? (list as string[]) : undefined;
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
    const body = await request.json().catch(() => null);
    if (body?.paths && !paths(body)) return new Response("Invalid files", { status: 400 });
    const sandbox = new Sandboxes();
    // Discarding everything throws away the runs not yet committed.
    const { undo, waiting } = paths(body)
      ? { undo: undefined, waiting: [] }
      : await undoState(db, sandbox, project).catch(() => ({ undo: undefined, waiting: [] }));
    await discardChanges(sandbox, project, paths(body));
    await markDropped(db, undo ? [undo, ...waiting] : waiting);
    await dropCheckpoints(db, project.id, project.workspace);
    await dropReview(db, project);
    return new Response(null, { status: 204 });
  });
}

export function POST(request: Request, context: Context) {
  return handle(request, context, async ({ db, project }) => {
    const body = await request.json().catch(() => null);
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (!message || message.length > MAX_MESSAGE) return new Response("Invalid message", { status: 400 });
    if (body.paths && !paths(body)) return new Response("Invalid files", { status: 400 });
    if (isRunActive(project.workspace)) return busy();
    const author = await commitAuthor(db, project.userId, github);
    const commit = await commitChanges(new Sandboxes(), project, author, message, paths(body));
    await dropReview(db, project);
    await recordAudit(db, project, "commit", commit);
    return Response.json({ commit });
  });
}
