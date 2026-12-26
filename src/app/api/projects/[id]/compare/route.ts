import { parseBackups } from "@/lib/agents/settings-form";
import { ChangesError } from "@/lib/changes";
import { compareModels, keepResult } from "@/lib/runs/compare";
import { RunActiveError } from "@/lib/runs/engine";
import { ownProject } from "@/lib/runs/own-project";
import { parseMessage } from "@/lib/runs/request";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/compare">;

const refused = (error: unknown) => {
  if (error instanceof RunActiveError || error instanceof ChangesError) {
    return new Response(error.message, { status: 409 });
  }
  throw error;
};

export async function POST(request: Request, { params }: Context) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const models = Array.isArray(body?.models) && body.models.length === 2 ? parseBackups(body.models.join("\n")) : null;
  if (!models || models.length !== 2) return new Response(msg("Choose two models."), { status: 400 });
  // Words only: images are attached to one conversation.
  const input = await parseMessage(own.db, own.project.id, own.project.userId, { message: body.message, mode: body.mode });
  if (input instanceof Response) return input;
  const { message, mode } = input;
  try {
    const ids = await compareModels(
      { db: own.db }, { projectId: own.project.id, userId: own.project.userId, message, mode, models },
    );
    return Response.json({ conversationIds: ids }, { status: 202 });
  } catch (error) {
    return refused(error);
  }
}

/** Keeps one result and deletes the other. */
export async function PATCH(request: Request, { params }: Context) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  if (!/^[0-9a-f-]{36}$/i.test(body?.keep)) return new Response("Not found", { status: 404 });
  try {
    const kept = await keepResult(own.db, own.project.id, body.keep);
    return new Response(null, { status: kept ? 204 : 404 });
  } catch (error) {
    return refused(error);
  }
}
