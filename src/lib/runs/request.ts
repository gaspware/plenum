/** Reads and checks a chat message sent by the browser. */
import type { Db } from "@/db";
import { getCredential } from "@/lib/agents/keys";
import { getAgentSlots } from "@/lib/agents/slots";
import { visionOf } from "@/lib/agents/vision";
import { parseUploads } from "@/lib/images";
import { MAX_IMAGES } from "@/lib/images/shared";

const MAX_MESSAGE = 50_000;

/** Returns a `Response` to send back when the message cannot be accepted. */
export async function parseMessage(db: Db, projectId: string, userId: string, body: Record<string, unknown> | null) {
  const images = parseUploads(body?.images);
  const imageIds: string[] = Array.isArray(body?.imageIds)
    ? body.imageIds.filter((id: unknown) => typeof id === "string")
    : [];
  if (!images || images.length + imageIds.length > MAX_IMAGES) return new Response("Invalid image", { status: 400 });
  const written = typeof body?.message === "string" ? body.message.trim() : "";
  const message = written || (images.length ? "See the attached image." : "");
  if (!message || message.length > MAX_MESSAGE) return new Response("Invalid message", { status: 400 });
  const mode = body?.mode ?? "implement";
  if (mode !== "plan" && mode !== "implement") return new Response("Invalid mode", { status: 400 });
  const conversationId = typeof body?.conversationId === "string" ? body.conversationId : undefined;
  if (images.length + imageIds.length > 0) {
    const slots = await getAgentSlots(db, projectId, userId);
    const { name, provider, model } = slots.find((s) => s.slot === "orchestrator")!;
    const credential = await getCredential(db, userId, provider);
    if (credential && (await visionOf({ provider, model }, credential)) === false) {
      return new Response(`${name} uses ${model}, which can’t see images.`, { status: 422 });
    }
  }
  return { message, mode: mode as "plan" | "implement", conversationId, images, imageIds };
}
