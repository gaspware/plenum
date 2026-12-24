import { getCredential } from "@/lib/agents/keys";
import { getAgentSlots } from "@/lib/agents/slots";
import { visionOf } from "@/lib/agents/vision";
import { ownProject } from "@/lib/runs/own-project";

/** Whether the orchestrator, which reads each message first, can see images. */
export async function GET(_request: Request, { params }: RouteContext<"/api/projects/[id]/vision">) {
  const own = await ownProject((await params).id, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const slots = await getAgentSlots(own.db, own.project.id, own.project.userId);
  const { name, provider, model } = slots.find((s) => s.slot === "orchestrator")!;
  const credential = await getCredential(own.db, own.project.userId, provider);
  const sees = credential && (await visionOf({ provider, model }, credential));
  return Response.json({ agent: name, model: `${provider}/${model}`, sees: sees ?? null });
}
