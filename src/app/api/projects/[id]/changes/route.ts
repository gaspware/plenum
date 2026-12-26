import { recordAudit } from "@/lib/audit";
import { ReauthRequiredError } from "@/lib/auth/tokens";
import { ChangesError, commitAuthor, commitChanges, diffChanges, discardChanges, type ChangesSandbox } from "@/lib/changes";
import { github } from "@/lib/github";
import { suggestInBackground } from "@/lib/learned-rules";
import { diffHash, dropReview } from "@/lib/review";
import { findProjectRepository, inRepository, repositoryView } from "@/lib/repositories";
import { dropCheckpoints, undoState } from "@/lib/runs/checkpoints";
import { isRunActive } from "@/lib/runs/engine";
import { ownCheckout } from "@/lib/runs/own-project";
import { markDropped } from "@/lib/scorecard";
import { Sandboxes } from "@/sandbox";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/changes">;
type Own = NonNullable<Awaited<ReturnType<typeof ownCheckout>>>;

const MAX_MESSAGE = 10_000;

async function handle(request: Request, { params }: Context, action: (own: Own & { sandbox: ChangesSandbox; extra: boolean }) => Promise<Response>) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  // `?repo=` works on one of the project's further repositories.
  const dir = new URL(request.url).searchParams.get("repo");
  const repository = dir ? await findProjectRepository(own.db, own.project.id, dir) : undefined;
  if (dir && !repository) return new Response("Not found", { status: 404 });
  const sandbox = new Sandboxes();
  try {
    return await action(repository
      ? { ...own, project: repositoryView(own.project, repository), sandbox: inRepository(sandbox, repository), extra: true }
      : { ...own, sandbox, extra: false });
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

const busy = () => new Response(msg("Wait for the run to finish, or stop it."), { status: 409 });

export function GET(request: Request, context: Context) {
  return handle(request, context, async ({ project, sandbox }) => {
    const changes = await diffChanges(sandbox, project);
    return Response.json({ ...changes, hash: diffHash(changes.diff) });
  });
}

export function DELETE(request: Request, context: Context) {
  return handle(request, context, async ({ db, project, sandbox, extra }) => {
    if (isRunActive(project.workspace)) return busy();
    const body = await request.json().catch(() => null);
    if (body?.paths && !paths(body)) return new Response("Invalid files", { status: 400 });
    // Discarding everything throws away the runs not yet committed.
    const { undo, waiting } = paths(body)
      ? { undo: undefined, waiting: [] }
      : await undoState(db, sandbox, project).catch(() => ({ undo: undefined, waiting: [] }));
    // Read before it is gone, to draft a rule from.
    const lost = await diffChanges(sandbox, project).then((c) => c.diff, () => "");
    await discardChanges(sandbox, project, paths(body));
    const dropped = undo ? [undo, ...waiting] : waiting;
    await markDropped(db, dropped);
    if (!extra) suggestInBackground(db, project.id, { kind: "discard", runIds: dropped, paths: paths(body), diff: lost });
    await dropCheckpoints(db, project.id, project.workspace);
    if (!extra) await dropReview(db, project);
    return new Response(null, { status: 204 });
  });
}

export function POST(request: Request, context: Context) {
  return handle(request, context, async ({ db, user, project, sandbox, extra }) => {
    const body = await request.json().catch(() => null);
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (!message || message.length > MAX_MESSAGE) return new Response("Invalid message", { status: 400 });
    if (body.paths && !paths(body)) return new Response("Invalid files", { status: 400 });
    if (isRunActive(project.workspace)) return busy();
    const author = await commitAuthor(db, project.userId, github);
    const commit = await commitChanges(sandbox, project, author, message, paths(body));
    if (!extra) await dropReview(db, project);
    await recordAudit(db, project, "commit", extra ? `${project.repository} ${commit}` : commit, user.login);
    return Response.json({ commit });
  });
}
