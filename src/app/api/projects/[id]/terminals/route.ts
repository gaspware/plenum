import { isRunActive } from "@/lib/runs/engine";
import { ownCheckout } from "@/lib/runs/own-project";
import { clampSize, listTerminals, openTerminal, TerminalLimitError } from "@/lib/terminal/sessions";
import { projectEnv } from "@/lib/variables";
import { Sandboxes } from "@/sandbox";
import { SandboxLimitError } from "@/sandbox/limit";

type Context = RouteContext<"/api/projects/[id]/terminals">;

export async function GET(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request);
  if (!own) return new Response("Not found", { status: 404 });
  const checkout = own.project.workspace;
  return Response.json({ terminals: listTerminals(checkout), running: isRunActive(checkout) });
}

/** Starts a shell with the project's variables, like the command runner. */
export async function POST(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  try {
    const { env } = await projectEnv(own.db, own.project.id);
    return Response.json(await openTerminal(new Sandboxes(), {
      projectId: own.project.id,
      checkout: own.project.workspace,
      size: clampSize(body?.cols, body?.rows),
      env,
    }));
  } catch (error) {
    if (error instanceof TerminalLimitError || error instanceof SandboxLimitError) {
      return new Response(error.message, { status: 409 });
    }
    console.error("Terminal:", error instanceof Error ? error.message : error);
    return new Response("The sandbox is not available.", { status: 502 });
  }
}
