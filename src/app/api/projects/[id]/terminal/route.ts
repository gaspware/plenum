import { ownProject } from "@/lib/runs/own-project";
import { MAX_COMMAND, openTestCommand, runCommand } from "@/lib/terminal";
import { Sandboxes } from "@/sandbox";

type Context = RouteContext<"/api/projects/[id]/terminal">;

const failed = (error: unknown) => {
  console.error("Terminal:", error instanceof Error ? error.message : error);
  return new Response("The sandbox is not available.", { status: 502 });
};

export async function GET(_request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  try {
    return Response.json({ testCommand: await openTestCommand(own.db, new Sandboxes(), own.project) });
  } catch (error) {
    return failed(error);
  }
}

/** Closing the request stops the command. */
export async function POST(request: Request, { params }: Context) {
  const own = await ownProject((await params).id);
  if (!own) return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  const command = typeof body?.command === "string" ? body.command : "";
  if (!command.trim() || command.length > MAX_COMMAND) return new Response("Invalid command", { status: 400 });
  try {
    return Response.json(await runCommand(new Sandboxes(), own.project.id, command, request.signal));
  } catch (error) {
    return failed(error);
  }
}
