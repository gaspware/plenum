import { getCredential } from "@/lib/agents/keys";
import { getAgentSlots } from "@/lib/agents/slots";
import { visionOf } from "@/lib/agents/vision";
import { parseUploads } from "@/lib/images";
import { MAX_IMAGES } from "@/lib/images/shared";
import { ownProject } from "@/lib/runs/own-project";
import { RunActiveError, startRun } from "@/lib/runs/engine";

const MAX_MESSAGE = 50_000;

export async function POST(request: Request, { params }: RouteContext<"/api/projects/[id]/runs">) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const images = parseUploads(body?.images);
  const imageIds: string[] = Array.isArray(body?.imageIds)
    ? body.imageIds.filter((id: unknown) => typeof id === "string")
    : [];
  if (!images || images.length + imageIds.length > MAX_IMAGES) return new Response("Invalid image", { status: 400 });
  const attached = images.length + imageIds.length > 0;
  const written = typeof body?.message === "string" ? body.message.trim() : "";
  const message = written || (images.length ? "See the attached image." : "");
  if (!message || message.length > MAX_MESSAGE) return new Response("Invalid message", { status: 400 });
  const mode = body.mode ?? "implement";
  if (mode !== "plan" && mode !== "implement") return new Response("Invalid mode", { status: 400 });
  const conversationId = typeof body.conversationId === "string" ? body.conversationId : undefined;
  if (attached) {
    const slots = await getAgentSlots(own.db, own.project.id, own.user.id);
    const { name, provider, model } = slots.find((s) => s.slot === "orchestrator")!;
    const credential = await getCredential(own.db, own.user.id, provider);
    if (credential && (await visionOf({ provider, model }, credential)) === false) {
      return new Response(`${name} uses ${model}, which can’t see images.`, { status: 422 });
    }
  }
  try {
    const run = await startRun(
      { db: own.db },
      { projectId: own.project.id, userId: own.user.id, conversationId, message, mode, images, imageIds },
    );
    return Response.json({ runId: run.runId, conversationId: run.conversationId }, { status: 202 });
  } catch (error) {
    if (error instanceof RunActiveError) return new Response(error.message, { status: 409 });
    throw error;
  }
}
