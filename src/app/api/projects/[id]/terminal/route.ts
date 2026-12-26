import { onPhpVersions, testVersions } from "@/lib/environment/catalog";
import { ownCheckout } from "@/lib/runs/own-project";
import { openTestCommand } from "@/lib/terminal";
import { listVariables } from "@/lib/variables";
import { Sandboxes } from "@/sandbox";
import { msg } from "@/lib/i18n";

type Context = RouteContext<"/api/projects/[id]/terminal">;

const failed = (error: unknown) => {
  console.error("Terminal:", error instanceof Error ? error.message : error);
  return new Response(msg("The sandbox is not available."), { status: 502 });
};

export async function GET(request: Request, { params }: Context) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  try {
    const command = await openTestCommand(own.db, new Sandboxes(), own.project);
    const testCommand = command && onPhpVersions(command, testVersions(own.project));
    const variables = (await listVariables(own.db, own.project.id)).length;
    return Response.json({ testCommand, variables });
  } catch (error) {
    return failed(error);
  }
}
