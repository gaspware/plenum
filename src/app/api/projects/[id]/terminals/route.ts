import { hasEditors } from "@/lib/projects/sharing";
import { isRunActive, StoppedError } from "@/lib/runs/engine";
import { ownCheckout } from "@/lib/runs/own-project";
import { isStopped } from "@/lib/stop/state";
import { AGENTS, isAgentId } from "@/lib/terminal/agents";
import { clampSize, listTerminals, openTerminal, TerminalLimitError } from "@/lib/terminal/sessions";
import { projectEnv } from "@/lib/variables";
import { Sandboxes } from "@/sandbox";
import { agentKey, ClaudeSandboxes, sharedEnv } from "@/sandbox/claude";
import { enabledAgents } from "@/sandbox/config";
import { SandboxLimitError } from "@/sandbox/limit";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/terminals">;

export async function GET(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const agent = agentOf(request);
  if (agent && own.user.id !== own.project.userId) return new Response("Not found", { status: 404 });
  const checkout = own.project.workspace;
  const key = agent ? agentKey(checkout, agent) : checkout;
  return Response.json({ terminals: listTerminals(key), running: isRunActive(checkout) });
}

/** `?agent=` is for the terminals of that agent's container. */
const agentOf = (request: Request) => {
  const value = new URL(request.url).searchParams.get("agent");
  return isAgentId(value) ? value : null;
};

/** Starts a shell with the project's variables, or an agent with them. */
export async function POST(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const agent = agentOf(request);
  if (agent && (!enabledAgents().includes(agent) || own.user.id !== own.project.userId)) {
    return new Response(`${AGENTS[agent].name} is not turned on.`, { status: 404 });
  }
  // A shell typed into by hand stays available; an agent waits for resume.
  if (agent && await isStopped(own.db, own.project.userId)) return new Response(new StoppedError().message, { status: 409 });
  try {
    const { env } = await projectEnv(own.db, own.project.id);
    const shared = agent ? await hasEditors(own.db, own.project.id) : false;
    // Only Claude Code can be told to leave the repository's own settings out.
    if (agent && agent !== "claude" && shared) {
      return new Response(`${AGENTS[agent].name} is not available in projects that others can edit.`, { status: 409 });
    }
    return Response.json(await openTerminal(agent ? new ClaudeSandboxes(own.user.id) : new Sandboxes(), {
      projectId: own.project.id,
      checkout: agent ? agentKey(own.project.workspace, agent) : own.project.workspace,
      size: clampSize(body?.cols, body?.rows),
      env: agent === "claude" ? [...env, ...sharedEnv(shared)] : env,
    }));
  } catch (error) {
    if (error instanceof TerminalLimitError || error instanceof SandboxLimitError) {
      return new Response(error.message, { status: 409 });
    }
    console.error("Terminal:", error instanceof Error ? error.message : error);
    return new Response(msg("The sandbox is not available."), { status: 502 });
  }
}
