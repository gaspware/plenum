import { getDb } from "@/db";
import { BudgetError } from "@/lib/agents/budget";
import { MissingKeyError, ProviderError } from "@/lib/agents/call";
import { getCurrentUser } from "@/lib/auth/current-user";
import { LocalUnavailableError } from "@/lib/local/relay";
import { findChat, QuickChatError, sendMessage } from "@/lib/quick-chat";
import { msg } from "@/lib/i18n";

/** Answers one message, as lines of JSON: `delta` while the model writes, then `done` or `error`. */
export async function POST(request: Request, { params }: RouteContext<"/api/quick/[id]">) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const db = getDb();
  const chat = await findChat(db, user.id, (await params).id);
  if (!chat) return new Response("Not found", { status: 404 });
  const { text } = (await request.json().catch(() => null)) ?? {};
  if (typeof text !== "string") return new Response("Invalid message", { status: 400 });
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (line: object) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        } catch {
          // The reader left; the answer is still stored.
        }
      };
      try {
        send({ done: await sendMessage(db, chat, text, { onText: (delta) => send({ delta }) }) });
      } catch (error) {
        const known = [BudgetError, LocalUnavailableError, MissingKeyError, ProviderError, QuickChatError]
          .some((type) => error instanceof type);
        if (!known) console.error("Quick chat failed:", error instanceof Error ? error.message : error);
        send({ error: known ? (error as Error).message : msg("The message could not be answered.") });
      }
      try {
        controller.close();
      } catch {
        // Already cancelled.
      }
    },
  });
  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
  });
}
