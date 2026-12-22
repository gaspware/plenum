import { getCurrentUser } from "@/lib/auth/current-user";
import { connectRelay, replyToJob, setRelayModels } from "@/lib/local/relay";
import type { RelayMessage } from "@/lib/local/shared";

export const dynamic = "force-dynamic";

/** Server-sent events: the model requests for this page to make on its PC. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const encoder = new TextEncoder();
  let close = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const write = (chunk: string) => {
        if (open) controller.enqueue(encoder.encode(chunk));
      };
      const relay = connectRelay(
        user.id,
        (message: RelayMessage) => write(`data: ${JSON.stringify(message)}\n\n`),
        () => {
          close();
          controller.close();
        },
      );
      const heartbeat = setInterval(() => write(": ping\n\n"), 25_000);
      close = () => {
        open = false;
        clearInterval(heartbeat);
        relay.close();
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

/** The models a page found, or part of its answer to a job. 404 tells it to give up. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response("Forbidden", { status: 403 });
  const body = await request.json().catch(() => null);
  const relay = String(body?.relay ?? "");
  const found = body?.job
    ? replyToJob(user.id, relay, String(body.job), {
        status: Number.isInteger(body.status) && body.status >= 200 && body.status <= 599 ? body.status : undefined,
        chunk: typeof body.chunk === "string" ? body.chunk : undefined,
        done: body.done === true,
        error: typeof body.error === "string" ? body.error.slice(0, 500) : undefined,
      })
    : setRelayModels(user.id, relay, body?.models);
  return new Response(null, { status: found ? 204 : 404 });
}
