import { cookies } from "next/headers";

import { SESSION_COOKIE } from "@/lib/auth/session";
import { grantedProject } from "@/lib/preview/ticket";
import { ownProject } from "@/lib/runs/own-project";
import { clampSize, closeTerminal, resizeTerminal, isAgentTerminal, terminalProject, watchTerminal, writeTerminal } from "@/lib/terminal/sessions";
import { msg } from "@/lib/i18n";

export const dynamic = "force-dynamic";

type Context = RouteContext<"/api/projects/[id]/terminals/[terminal]">;

const MAX_INPUT = 64 * 1024;
const HEARTBEAT_MS = 25_000;
/** A browser this far behind is cut off. It reconnects and gets the recent output again. */
const MAX_QUEUED_BYTES = 2 * 1024 * 1024;

const gone = () => new Response(msg("This terminal has ended."), { status: 404 });

/** The signed-in user's terminal in their own project, or null. */
async function ownTerminal({ params }: Context) {
  const { id, terminal } = await params;
  const own = await ownProject(id, "editor");
  if (!own || terminalProject(terminal) !== own.project.id) return null;
  // Agents' terminals are the owner's alone.
  if (own.project.role !== "owner" && isAgentTerminal(terminal)) return null;
  return { ...own, terminal };
}

/** Server-sent events: base64 terminal output, first what there is as `replay`. `exit` says the shell is over. */
export async function GET(request: Request, context: Context) {
  const own = await ownTerminal(context);
  if (!own) return gone();
  const session = (await cookies()).get(SESSION_COOKIE)!.value;
  const encoder = new TextEncoder();
  let close = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const heartbeat = setInterval(() => {
        write(": ping\n\n");
        // Signing out, or losing access, ends the stream.
        void grantedProject(own.db, { session, projectId: own.project.id }).then((ok) => ok || close()).catch(close);
      }, HEARTBEAT_MS);
      let unwatch: (() => void) | null = null;
      close = () => {
        if (!open) return;
        open = false;
        clearInterval(heartbeat);
        unwatch?.();
        try {
          controller.close();
        } catch {
          // The browser already left.
        }
      };
      const write = (chunk: string) => {
        if (!open) return;
        controller.enqueue(encoder.encode(chunk));
        if ((controller.desiredSize ?? 0) < 0) close();
      };
      // Each connection starts over, so the screen is cleared before the replay.
      write("event: reset\ndata:\n\n");
      unwatch = watchTerminal(own.terminal, {
        data: (chunk, replay) => write(`${replay ? "event: replay\n" : ""}data: ${chunk.toString("base64")}\n\n`),
        end: () => {
          write("event: exit\ndata:\n\n");
          close();
        },
      });
      if (!unwatch) {
        write("event: exit\ndata:\n\n");
        return close();
      }
      if (!open) return unwatch();
      request.signal.addEventListener("abort", close, { once: true });
    },
    cancel: () => close(),
  }, new ByteLengthQueuingStrategy({ highWaterMark: MAX_QUEUED_BYTES }));
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}

/** `{ data }` is typed input; `{ cols, rows }` is a new size. Send one request at a time to keep the order. */
export async function POST(request: Request, context: Context) {
  const own = await ownTerminal(context);
  if (!own) return gone();
  const body = await request.json().catch(() => null);
  if (typeof body?.data === "string") {
    if (body.data.length > MAX_INPUT) return new Response(msg("Too much input at once"), { status: 413 });
    return writeTerminal(own.terminal, body.data) ? new Response(null, { status: 204 }) : gone();
  }
  if (body?.cols === undefined) return new Response("Invalid request", { status: 400 });
  const resized = await resizeTerminal(own.terminal, clampSize(body.cols, body.rows)).catch(() => false);
  return resized ? new Response(null, { status: 204 }) : gone();
}

export async function DELETE(_request: Request, context: Context) {
  const own = await ownTerminal(context);
  if (own) await closeTerminal(own.terminal);
  return new Response(null, { status: 204 });
}
