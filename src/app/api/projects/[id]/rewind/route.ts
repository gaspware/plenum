import { ChangesError } from "@/lib/changes";
import { holdCheckout, isRunActive, notifyIdle } from "@/lib/runs/engine";
import { ownCheckout } from "@/lib/runs/own-project";
import { rewind } from "@/lib/runs/rewind";
import { Sandboxes } from "@/sandbox";
import { msg } from "@/lib/i18n";

export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/rewind">) {
  // The conversation in the query also chooses the checkout.
  const conversation = new URL(request.url).searchParams.get("conversation");
  const own = conversation ? await ownCheckout((await params).id, request, "editor") : null;
  if (!own || !conversation) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const { db, project } = own;
  if (isRunActive(project.workspace)) return new Response(msg("Wait for the run to finish, or stop it."), { status: 409 });
  const release = await holdCheckout(project.id, project.workspace);
  try {
    const result = await rewind(db, new Sandboxes(), project, conversation, {
      force: body?.force === true, keepFiles: body?.keepFiles === true,
    });
    return Response.json(result, { status: "edited" in result ? 409 : 200 });
  } catch (error) {
    if (error instanceof ChangesError) return Response.json({ error: error.message }, { status: 409 });
    throw error;
  } finally {
    release();
    notifyIdle(project.id);
  }
}
