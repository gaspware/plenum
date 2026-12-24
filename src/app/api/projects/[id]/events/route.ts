import { findConversation } from "@/lib/runs/engine";
import { subscribe, type Message } from "@/lib/runs/events";
import { publishQueue } from "@/lib/runs/followups";
import { ownProject } from "@/lib/runs/own-project";

export const dynamic = "force-dynamic";

/** Server-sent events: the stored conversation, then live activity. */
export async function GET(request: Request, { params }: RouteContext<"/api/projects/[id]/events">) {
  const own = await ownProject((await params).id, "editor");
  const id = new URL(request.url).searchParams.get("conversation") ?? "";
  const conversation = own && id && (await findConversation(own.db, own.project.id, id));
  if (!own || !conversation) return new Response("Not found", { status: 404 });
  const after = Number(request.headers.get("last-event-id")) || 0;
  const encoder = new TextEncoder();
  let close = () => {};
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const write = (chunk: string) => {
        if (open) controller.enqueue(encoder.encode(chunk));
      };
      const send = (message: Message) => {
        const data = `data: ${JSON.stringify(message)}\n\n`;
        write("event" in message ? `id: ${message.event.id}\n${data}` : data);
      };
      const unsubscribe = await subscribe(own.db, conversation.id, after, send);
      await publishQueue(own.db, conversation.id);
      const heartbeat = setInterval(() => write(": ping\n\n"), 25_000);
      close = () => {
        open = false;
        clearInterval(heartbeat);
        unsubscribe();
      };
      if (request.signal.aborted) close();
      else request.signal.addEventListener("abort", () => close(), { once: true });
    },
    cancel: () => close(),
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
