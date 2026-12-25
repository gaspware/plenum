import { apiProject } from "@/lib/api-v1";
import { listConversations } from "@/lib/runs/conversations";
import { TerminalProjectError, RunActiveError, startRun } from "@/lib/runs/engine";
import { parseMessage } from "@/lib/runs/request";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/v1/projects/[id]/tasks">;

export async function GET(request: Request, { params }: Context) {
  const found = await apiProject(request, (await params).id, "viewer");
  if (found instanceof Response) return found;
  const tasks = await listConversations(found.db, found.project.id);
  return Response.json(tasks.map(({ id, title }) => ({ id, title })));
}

/** `{ message, mode?, conversationId? }` starts a run; without `conversationId`, in a new task. */
export async function POST(request: Request, { params }: Context) {
  const found = await apiProject(request, (await params).id, "editor");
  if (found instanceof Response) return found;
  const { db, project } = found;
  const body = await request.json().catch(() => null);
  // The owner's keys and account are used, whoever asks.
  const input = await parseMessage(db, project.id, project.userId, body);
  if (input instanceof Response) return input;
  if (input.conversationId && !(await listConversations(db, project.id)).some((c) => c.id === input.conversationId)) {
    return new Response(msg("No such task"), { status: 404 });
  }
  try {
    const run = await startRun({ db }, { projectId: project.id, userId: project.userId, ...input, actor: `API token “${found.user.tokenName}”` });
    return Response.json({ conversationId: run.conversationId }, { status: 202 });
  } catch (error) {
    if (error instanceof RunActiveError || error instanceof TerminalProjectError) return new Response(error.message, { status: 409 });
    throw error;
  }
}
