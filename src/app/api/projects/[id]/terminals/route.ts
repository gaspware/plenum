import { hasEditors } from "@/lib/projects/sharing";
import { isRunActive } from "@/lib/runs/engine";
import { ownCheckout } from "@/lib/runs/own-project";
import { clampSize, listTerminals, openTerminal, TerminalLimitError } from "@/lib/terminal/sessions";
import { projectEnv } from "@/lib/variables";
import { Sandboxes } from "@/sandbox";
import { claudeKey, ClaudeSandboxes, sharedEnv } from "@/sandbox/claude";
import { claudeConfig } from "@/sandbox/config";
import { SandboxLimitError } from "@/sandbox/limit";

type Context = RouteContext<"/api/projects/[id]/terminals">;

export async function GET(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  if (isClaude(request) && own.user.id !== own.project.userId) return new Response("Not found", { status: 404 });
  const checkout = own.project.workspace;
  const key = isClaude(request) ? claudeKey(checkout) : checkout;
  return Response.json({ terminals: listTerminals(key), running: isRunActive(checkout) });
}

/** `?claude=1` is for the terminals of the Claude Code container. */
const isClaude = (request: Request) => new URL(request.url).searchParams.get("claude") === "1";

/** Starts a shell with the project's variables, or Claude Code with them. */
export async function POST(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const claude = isClaude(request);
  if (claude && (!claudeConfig().enabled || own.user.id !== own.project.userId)) return new Response("Claude Code is not turned on.", { status: 404 });
  try {
    const { env } = await projectEnv(own.db, own.project.id);
    return Response.json(await openTerminal(claude ? new ClaudeSandboxes(own.user.id) : new Sandboxes(), {
      projectId: own.project.id,
      checkout: claude ? claudeKey(own.project.workspace) : own.project.workspace,
      size: clampSize(body?.cols, body?.rows),
      env: claude ? [...env, ...sharedEnv(await hasEditors(own.db, own.project.id))] : env,
    }));
  } catch (error) {
    if (error instanceof TerminalLimitError || error instanceof SandboxLimitError) {
      return new Response(error.message, { status: 409 });
    }
    console.error("Terminal:", error instanceof Error ? error.message : error);
    return new Response("The sandbox is not available.", { status: 502 });
  }
}
