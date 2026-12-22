import { ownCheckout } from "@/lib/runs/own-project";
import { MAX_COMMAND, openTestCommand, runCommand } from "@/lib/terminal";
import { listVariables, projectEnv } from "@/lib/variables";
import { Sandboxes } from "@/sandbox";

type Context = RouteContext<"/api/projects/[id]/terminal">;

const failed = (error: unknown) => {
  console.error("Terminal:", error instanceof Error ? error.message : error);
  return new Response("The sandbox is not available.", { status: 502 });
};

export async function GET(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request);
  if (!own) return new Response("Not found", { status: 404 });
  try {
    const testCommand = await openTestCommand(own.db, new Sandboxes(), own.project);
    const variables = (await listVariables(own.db, own.project.id)).length;
    return Response.json({ testCommand, variables });
  } catch (error) {
    return failed(error);
  }
}

/** Closing the request stops the command. */
export async function POST(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const command = typeof body?.command === "string" ? body.command : "";
  if (!command.trim() || command.length > MAX_COMMAND) return new Response("Invalid command", { status: 400 });
  try {
    const { env } = await projectEnv(own.db, own.project.id);
    return Response.json(await runCommand(new Sandboxes(), own.project.workspace, command, request.signal, env));
  } catch (error) {
    return failed(error);
  }
}
