import { ChangesError } from "@/lib/changes";
import { suggestInBackground } from "@/lib/learned-rules";
import { applyUndo, undoState } from "@/lib/runs/checkpoints";
import { holdCheckout, isRunActive, notifyIdle } from "@/lib/runs/engine";
import { emit } from "@/lib/runs/events";
import { appendHistory } from "@/lib/runs/history";
import { ownCheckout } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/undo">;

const refused = (error: unknown) => {
  if (error instanceof ChangesError) return new Response(error.message, { status: 409 });
  throw error;
};

export async function GET(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  // While a run is going, nothing can be undone.
  if (isRunActive(own.project.workspace)) return Response.json({ undone: [], waiting: [], busy: true });
  return undoState(own.db, new Sandboxes(), own.project).then((state) => Response.json(state), refused);
}

export async function POST(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  if (typeof body?.runId !== "string") return new Response("Invalid run", { status: 400 });
  const redo = body.redo === true;
  const { db, project } = own;
  if (isRunActive(project.workspace)) return new Response(msg("Wait for the run to finish, or stop it."), { status: 409 });
  const release = await holdCheckout(project.id, project.workspace);
  try {
    const result = await applyUndo(db, new Sandboxes(), project, body.runId, { redo, force: body.force === true });
    if ("edited" in result) return Response.json(result, { status: 409 });
    const { conversationId, files } = result;
    if (!redo) suggestInBackground(db, project.id, { kind: "undo", runId: body.runId });
    if (conversationId) {
      // The agents would otherwise think their edits are still there.
      const what = redo ? "restored the changes you made" : "undid the changes you made";
      await appendHistory(db, conversationId, [{
        role: "user",
        content: `Note: I ${what} in an earlier run, in: ${files.slice(0, 30).join(", ")}. Read files again before editing them.`,
      }]);
      await emit(db, conversationId, { type: "undo", runId: body.runId, redo, count: files.length });
    }
    return Response.json({ count: files.length });
  } catch (error) {
    return refused(error);
  } finally {
    release();
    notifyIdle(project.id);
  }
}
