import { Readable } from "node:stream";

import { ownCheckout } from "@/lib/runs/own-project";
import { Sandboxes } from "@/sandbox";
import { SandboxLimitError } from "@/sandbox/limit";
import { listOutputs, openOutput } from "@/sandbox/outputs";
import { msg } from "@/lib/i18n";

/** Without `path`, what there is to download. With it, that file, or that folder as a .tar.gz. */
export async function GET(request: Request, { params }: RouteContext<"/api/projects/[id]/outputs">) {
  const own = await ownCheckout((await params).id, request, "editor");
  if (!own) return new Response("Not found", { status: 404 });
  const sandbox = new Sandboxes();
  const path = new URL(request.url).searchParams.get("path");
  try {
    await sandbox.ensure(own.project.workspace);
    if (path === null) return Response.json(await listOutputs(sandbox, own.project.workspace));
    const output = await openOutput(sandbox, own.project.workspace, path);
    if (!output) return new Response("Not found", { status: 404 });
    return new Response(Readable.toWeb(output.stream) as ReadableStream, {
      headers: {
        // Never shown in the page: these are files made by untrusted code.
        "content-type": "application/octet-stream",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(output.name)}`,
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof SandboxLimitError) return new Response(error.message, { status: 503 });
    console.error("Could not read the outputs:", error);
    return new Response(msg("Could not read the outputs."), { status: 500 });
  }
}
